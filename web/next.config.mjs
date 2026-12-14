/**
 * SPECTRE web — Next.js config
 * Author: gurvinny
 */
import { securityHeaders } from "./securityHeaders.mjs";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8100";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Standalone output for a small Docker runtime image.
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  // No route uses next/image, so disabling the optimizer removes the
  // /_next/image endpoint and the sharp codec path from the attack surface.
  images: { unoptimized: true },
  // Allow the dev server to be reached over the LAN host IP (cross-origin dev).
  // HOST_IP is the same value the compose stack uses; nothing is hardcoded.
  allowedDevOrigins: process.env.HOST_IP ? [process.env.HOST_IP] : [],
  env: {
    NEXT_PUBLIC_API_BASE: API_BASE,
  },
  async headers() {
    const dev = process.env.NODE_ENV !== "production";
    return [{ source: "/:path*", headers: securityHeaders(API_BASE, { dev }) }];
  },
};

export default nextConfig;
