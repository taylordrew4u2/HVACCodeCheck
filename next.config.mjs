import { fileURLToPath } from "node:url";

const isDocker = process.env.DOCKER_BUILD === "1";

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: fileURLToPath(new URL(".", import.meta.url)),
  ...(isDocker ? { output: "standalone" } : {}),
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
