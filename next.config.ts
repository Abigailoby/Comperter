import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Ensure pdfjs-dist and canvas-related client code work cleanly
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
