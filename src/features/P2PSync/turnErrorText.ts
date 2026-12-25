import { uiText } from "@/common/uiText";
import { translateIfAvailable } from "@/common/translation";

/** Localise provider validation messages only at the user-interface boundary. */
export function localiseTurnError(message: string): string {
    switch (message) {
        case "Enter a TURN Key ID.":
            return translateIfAvailable("Enter a TURN Key ID.");
        case "TURN Key ID contains unsupported characters.":
            return translateIfAvailable("TURN Key ID contains unsupported characters.");
        case "Enter a TURN Key API Token.":
            return translateIfAvailable("Enter a TURN Key API Token.");
        case "TURN Key API Token must use Bearer token syntax.":
            return translateIfAvailable("TURN Key API Token must use Bearer token syntax.");
        case "The selected TURN configuration is not supported.":
            return translateIfAvailable("The selected TURN configuration is not supported.");
        case "The Cloudflare TURN configuration is invalid.":
            return uiText("The Cloudflare TURN configuration is invalid.", "Cloudflare TURNの設定が無効です。");
        case "The Cloudflare TURN credential request was not authorised.":
            return uiText(
                "The Cloudflare TURN credential request was not authorised.",
                "Cloudflare TURNの認証情報の取得が許可されませんでした。"
            );
        case "The Cloudflare TURN service is unavailable.":
            return uiText("The Cloudflare TURN service is unavailable.", "Cloudflare TURNサービスを利用できません。");
        case "The Cloudflare TURN service returned an invalid response.":
            return uiText(
                "The Cloudflare TURN service returned an invalid response.",
                "Cloudflare TURNサービスから無効な応答が返されました。"
            );
        default:
            return translateIfAvailable(message);
    }
}
