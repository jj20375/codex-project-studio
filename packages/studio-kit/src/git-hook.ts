/** @file git pre-commit 腳本內容與位置；hook 放在 .studio/hooks 並以 core.hooksPath 指向，讓 hook 隨 repo 版本控管。 */

/** pre-commit 腳本在專案中的位置。 */
export const preCommitPath = '.studio/hooks/pre-commit';
/** core.hooksPath 應設定的值。 */
export const studioHooksPath = '.studio/hooks';
/** pre-commit 腳本：commit 前只檢查暫存區中的檔案。 */
export const preCommitScript = '#!/bin/sh\n# 由 studio sync 產生，請勿手動修改；commit 前檢查暫存區中的檔案是否符合規範。\nexec node .studio/studio.mjs check --staged\n';
