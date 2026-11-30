import { existsSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 첫 화면 그림(public/hero.webp)은 사용자가 나중에 넣는다. 파일이 있을 때만 그리도록 빌드 때 확인한다.
  env: {
    NEXT_PUBLIC_HAS_HERO: existsSync(join(process.cwd(), "public", "hero.webp")) ? "1" : "",
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
