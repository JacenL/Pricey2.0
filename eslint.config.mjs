import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const config = [
  { ignores: [".next/**", ".pnpm-store/**", "node_modules/**", "next-env.d.ts", ".agents/**", ".claude/**", "notes/**", "private/**"] },
  ...nextVitals,
  ...nextTypescript,
];

export default config;
