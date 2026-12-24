import { SITE_CLOSED } from './lib/maintenanceMode.js'

const speechFiles = [
  './scripts/read-capture-speech.mjs',
  './.capture-speech/tiny.bin',
  './node_modules/@ffmpeg-installer/linux-x64/ffmpeg',
  './node_modules/@fugood/node-whisper-wasm/**/*'
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    outputFileTracingIncludes: {
      '/api/internal/capture-processing': speechFiles,
      '/api/admin/capture': speechFiles
    }
  },
  images: {
    domains: ['res.cloudinary.com'],
  },
  // Keep legacy single-card shopping and checkout closed.
  // The public homepage is the independently curated team-bundle catalog.
  async redirects() {
    if (!SITE_CLOSED) return []
    return [
      { source: '/shop', destination: '/bins', permanent: false },
      { source: '/shop/:path*', destination: '/bins', permanent: false },
      { source: '/cart', destination: '/bins', permanent: false },
      { source: '/team/:path*', destination: '/', permanent: false },

    ]
  },
};

export default nextConfig;
