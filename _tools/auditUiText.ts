import * as ts from "typescript";
import { parse } from "svelte/compiler";

// Only identifiers, product names, units and sample addresses which can stand alone in the Japanese UI.
const technical =
    /^(?:OK|ID|URL|URI|DB|P2P|JWT|TURN|STUN|RTC|JSON|CSS|HTML|QR|API|CouchDB|LiveSync|Self-hosted LiveSync(?: · WebPeer)?|Obsidian|WebPeer|IndexedDB|IDB|MinIO|S3|HS256|HS512|ES256|ES512|KiB|MiB|GiB|ms|px|(?:https?|wss|obsidian|turns?):\S+(?:, wss:\S+)?)$/i;
const displayProperty =
    /^(?:title|subtitle|label|text|description|desc|placeholder|message|buttonText|tooltip|aria-label|alt)$/;
const directMethods =
    /^(?:setName|setTitle|setDesc|setDescription|setText|setButtonText|setPlaceholder|setTooltip|setLabel|appendText|createTextNode|setMessage|setContent|alert|prompt|Notice|notice|_notice|showNotice|askSelectString|promptCopyToClipboard|ensureAvailable)$/;
const translationCalls = new Set([
    "$msg",
    "$t",
    "_msg",
    "msg",
    "catalogueMessage",
    "translate",
    "translateMessage",
    "translateIfAvailable",
]);

function english(value: string) {
    const words = value.replace(/\{(?:\d+|HERE)\}/g, " ").trim();
    return /[A-Za-z]{2}/.test(words) && !/[ぁ-鿿]/.test(words) && !technical.test(words);
}

function unwrap(node: ts.Expression): ts.Expression {
    while (
        ts.isAsExpression(node) ||
        ts.isParenthesizedExpression(node) ||
        ts.isSatisfiesExpression(node) ||
        ts.isNonNullExpression(node)
    ) {
        node = node.expression;
    }
    return node;
}

function nameOf(node: ts.Expression) {
    return ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text : "";
}

function tokens(text: string) {
    return [...text.matchAll(/\{(?:\d+|HERE)\}/g)].map(([match]) => match).sort();
}

/** Trace local display values to their literals. Do not inspect callback bodies as labels or translate protocol values. */
export function auditUiSource(
    filename: string,
    source: string,
    translated: ReadonlySet<string>,
    catalogue: ReadonlySet<string>
) {
    const errors = new Set<string>();
    const report = (position: number, value: string) => {
        const line = source.slice(0, position).split("\n").length;
        errors.add(filename + ":" + line + ": " + value.trim().replace(/\s+/g, " ").slice(0, 130));
    };

    const scriptValues = new Map<string, () => void>();
    function inspect(text: string, offset: number, rendered = false) {
        const file = ts.createSourceFile("ui.ts", text, ts.ScriptTarget.Latest, true);
        const position = (node: ts.Node) => offset + node.getStart(file);
        const bindings = new Map<ts.Node, Map<string, ts.Expression>>();
        const visit = (node: ts.Node) => {
            if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
                const scope = ts.findAncestor(node, (n) => ts.isBlock(n) || ts.isSourceFile(n));
                if (scope) {
                    if (!bindings.has(scope)) bindings.set(scope, new Map());
                    bindings.get(scope)?.set(node.name.text, node.initializer);
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(file);
        function lookup(node: ts.Identifier) {
            for (let scope: ts.Node | undefined = node.parent; scope; scope = scope.parent) {
                const value = bindings.get(scope)?.get(node.text);
                if (value) return value;
                if (ts.isFunctionLike(scope) && scope.parameters.some((p) => p.name.getText(file) === node.text)) break;
            }
            return undefined;
        }
        const seen = new Set<ts.Node>();
        function display(input?: ts.Expression): void {
            if (!input) return;
            const node = unwrap(input);
            if (seen.has(node)) return;
            seen.add(node);
            if (ts.isIdentifier(node)) {
                const binding = lookup(node);
                if (binding) display(binding);
                else if (rendered) scriptValues.get(node.text)?.();
                return;
            }
            if (ts.isCallExpression(node) && ["$derived", "$state"].includes(nameOf(node.expression)))
                display(node.arguments[0]);
            if (ts.isArrayLiteralExpression(node)) node.elements.forEach(display);
            if (ts.isSpreadElement(node)) display(node.expression);
            if (ts.isConditionalExpression(node)) {
                display(node.whenTrue);
                display(node.whenFalse);
            }
            if (
                ts.isBinaryExpression(node) &&
                [ts.SyntaxKind.PlusToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(
                    node.operatorToken.kind
                )
            ) {
                display(node.left);
                display(node.right);
            }
            if (ts.isObjectLiteralExpression(node)) {
                for (const prop of node.properties) {
                    if (ts.isShorthandPropertyAssignment(prop) && displayProperty.test(prop.name.text))
                        display(prop.name);
                    if (
                        ts.isPropertyAssignment(prop) &&
                        displayProperty.test(prop.name.getText(file).replace(/["']/g, ""))
                    )
                        display(prop.initializer);
                }
            }
            if (ts.isTemplateExpression(node)) {
                const value = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(" ");
                if (english(value)) report(position(node), value);
                for (const span of node.templateSpans) display(span.expression);
            }
            if (ts.isStringLiteralLike(node) && english(node.text)) report(position(node), node.text);
        }

        function isNotice(level?: ts.Expression) {
            if (!level) return false;
            const value = ts.isIdentifier(level) ? (lookup(level) ?? level) : level;
            return /\bLOG_LEVEL_(NOTICE|URGENT|WARNING)\b/.test(value.getText(file));
        }
        function check(node: ts.Node) {
            if (rendered && ts.isExpressionStatement(node)) display(node.expression);
            if (
                ts.isPropertyAssignment(node) &&
                /^(?:title|body)$/.test(node.name.getText(file)) &&
                ts.findAncestor(
                    node,
                    (p) => ts.isVariableDeclaration(p) && p.name.getText(file).endsWith("OUTCOME_COPY")
                )
            )
                display(node.initializer);
            if (
                ts.isBinaryExpression(node) &&
                node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isPropertyAccessExpression(node.left) &&
                /^(?:innerText|textContent|title|text|placeholder|ariaLabel)$/.test(node.left.name.text)
            )
                display(node.right);
            if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
                const name = nameOf(node.expression);
                const args = node.arguments ?? [];
                const [first, second, third] = args;
                if ((name === "uiFormat" || name === "uiText") && !filename.endsWith("/uiText.ts")) {
                    if (
                        !first ||
                        !second ||
                        !ts.isStringLiteralLike(first) ||
                        !ts.isStringLiteralLike(second) ||
                        !/[ぁ-鿿]/.test(second.text)
                    ) {
                        report(position(node), "Expected literal English and Japanese UI text");
                    } else {
                        const fields = tokens(first.text);
                        if (
                            fields.join() !== tokens(second.text).join() ||
                            (name === "uiFormat" &&
                                (fields.filter((f) => f !== "{HERE}").length !== args.length - 2 ||
                                    args.slice(2).some((_, i) => !fields.includes("{" + i + "}"))))
                        ) {
                            report(position(node), "Mismatched UI placeholders in " + first.text);
                        }
                        if (catalogue.has(first.text))
                            report(position(node), "Use the upstream catalogue key " + first.text);
                    }
                }
                if (
                    translationCalls.has(name) &&
                    first &&
                    ts.isStringLiteralLike(first) &&
                    english(first.text) &&
                    !translated.has(first.text)
                ) {
                    report(position(first), "Missing Japanese translation for " + first.text);
                }
                if (directMethods.test(name) || name === "_progress") display(first);
                if ((name === "log" || name === "done") && ts.isPropertyAccessExpression(node.expression)) {
                    const receiver = node.expression.expression;
                    const init = ts.isIdentifier(receiver) ? lookup(receiver) : undefined;
                    if ((init && init.getText(file).includes("._progress(")) || /Progress$/.test(nameOf(receiver)))
                        display(first);
                }
                if (/^(?:createDiv|createSpan|createEl|createElement)$/.test(name)) {
                    const options = name === "createEl" || name === "createElement" ? second : first;
                    if (options && !ts.isStringLiteralLike(options)) display(options);
                }
                if (/^(?:addOption|addRibbonIcon|askInPopup|setTooltip)$/.test(name)) display(second);
                if (
                    name === "setAttribute" &&
                    first &&
                    ts.isStringLiteralLike(first) &&
                    displayProperty.test(first.text)
                )
                    display(second);
                if (name === "confirm" || name === "confirmWithMessage") args.slice(0, 4).forEach(display);
                if (name === "askSelectStringDialogue" || name === "askYesNoDialog" || name === "askString") {
                    display(first);
                    display(second);
                    display(third);
                }
                if (name === "setItem" && third && ts.isObjectLiteralExpression(third)) display(third);
                if (/^(?:log|Logger|_log|addLog)$/.test(name) && isNotice(second)) display(first);
            }
            ts.forEachChild(node, check);
        }
        if (!rendered && filename.endsWith(".svelte")) {
            for (const [key, value] of bindings.get(file) ?? []) scriptValues.set(key, () => display(value));
        }
        check(file);
    }

    if (filename.endsWith(".svelte")) {
        const component = parse(source, { modern: true });
        for (const script of [component.module, component.instance]) {
            if (!script) continue;
            const start = source.indexOf(">", script.start) + 1;
            inspect(source.slice(start, source.lastIndexOf("</script", script.end)), start);
        }
        // Walk Svelte syntax rather than raw markup so that comments, styles and event handlers are excluded.
        function markup(value: unknown, isText = true, translatedProp = false) {
            if (!value || typeof value !== "object") return;
            if (Array.isArray(value)) {
                for (const child of value as unknown[]) markup(child, isText, translatedProp);
                return;
            }
            const node = value as Record<string, unknown>;
            if (node.type === "Attribute") {
                if (displayProperty.test(String(node.name))) markup(node.value, true, translatedProp);
                return;
            }
            if (node.type === "Text" && typeof node.data === "string" && isText && english(node.data)) {
                if (!translatedProp || !translated.has(node.data)) report(Number(node.start), node.data);
            }
            if (node.type === "ExpressionTag" && isText) {
                const expr = node.expression as { start: number; end: number };
                inspect("(" + source.slice(expr.start, expr.end) + ")", expr.start - 1, true);
                return;
            }
            if (node.type === "Comment") return;
            for (const [key, child] of Object.entries(node)) {
                if (key === "attributes")
                    markup(
                        child,
                        false,
                        node.type === "Component" &&
                            /^(DialogHeader|InfoNote|Decision|InputRow|Guidance|Option|Password)$/.test(
                                String(node.name)
                            )
                    );
                else if (key !== "expression" && key !== "metadata" && key !== "loc") markup(child, isText);
            }
        }
        markup(component.fragment);
    } else {
        inspect(source, 0);
    }
    return [...errors];
}
