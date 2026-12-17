// ESLint flat config（#432 で旧形式の .eslintrc.json から移行）。
// eslint-config-next 15 は旧形式の設定しか公開していないため、FlatCompat で読み込む。
// ルールは移行前と同じ（next/core-web-vitals + next/typescript）。
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({
  baseDirectory: dirname(fileURLToPath(import.meta.url)),
});

const eslintConfig = [
  {
    // ビルド生成物・依存・自動生成ファイルは検査しない
    ignores: [".next/**", "node_modules/**", "public/**", "next-env.d.ts"],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
];

export default eslintConfig;
