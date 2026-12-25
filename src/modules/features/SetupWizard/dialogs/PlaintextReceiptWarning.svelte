<script lang="ts">
    import InfoNote from "@/modules/services/LiveSyncUI/components/InfoNote.svelte";
    import { uiText } from "@/common/uiText";
</script>

<InfoNote warning>
    {uiText("Accepting unencrypted content will be enabled. Third-party tools can add content without the E2EE passphrase. Anyone with database write access can inject plaintext. This affects received content only; content sent by this plug-in remains encrypted.", "暗号化されていない内容の受け入れが有効になります。サードパーティーのツールが E2EE のパスフレーズなしで内容を追加できます。データベースへの書き込み権限を持つ人は誰でも平文を挿入できます。受信時にのみ適用され、このプラグインから送信する内容は引き続き暗号化されます。")}
</InfoNote>
