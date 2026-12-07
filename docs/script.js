// ===== OS Detection =====
function detectOS() {
  const userAgent = window.navigator.userAgent.toLowerCase()
  const platform = window.navigator.platform.toLowerCase()

  // Detect macOS
  if (platform.includes('mac')) {
    // Check for Apple Silicon (M1/M2/M3/M4)
    // Strategy: Use multiple detection methods for better accuracy
    let isARM = false

    // Method 1: Check for ARM64 in platform (most reliable when available)
    if (platform.includes('arm')) {
      isARM = true
    }

    // Method 2: Check WebGL renderer for Apple GPU indicators
    try {
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl')
      if (gl) {
        const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
        if (debugInfo) {
          const renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL).toLowerCase()
          // Apple Silicon uses Apple M1/M2/M3/M4 GPU
          if (renderer.includes('apple m') || renderer.includes('apple gpu')) {
            isARM = true
          }
        }
      }
    } catch (e) {
      // WebGL detection failed, continue with other methods
    }

    // Method 3: Default to Apple Silicon for macOS 11+ (Big Sur and later)
    // Most Macs sold since 2020 are Apple Silicon
    if (!isARM) {
      const match = userAgent.match(/mac os x (\d+)[._](\d+)/)
      if (match) {
        const majorVersion = parseInt(match[1])
        // macOS 11 (Big Sur) and later - more likely to be Apple Silicon
        // Default to ARM, user can select Intel from secondary links if needed
        if (majorVersion >= 11) {
          isARM = true
        }
      }
    }

    return {
      os: 'mac',
      arch: isARM ? 'aarch64' : 'x64',
      displayName: isARM ? 'macOS Apple Silicon' : 'macOS Intel',
    }
  }

  // Detect Android
  if (userAgent.includes('android')) {
    return {
      os: 'android',
      arch: 'aarch64',
      displayName: 'Android',
    }
  }

  // Detect Windows
  if (platform.includes('win') || userAgent.includes('windows')) {
    return {
      os: 'windows',
      arch: 'x64',
      displayName: 'Windows',
    }
  }

  // Detect Linux
  if (platform.includes('linux') || userAgent.includes('linux')) {
    return {
      os: 'linux',
      arch: 'x64',
      displayName: 'Linux',
    }
  }

  // Default to Windows if unknown
  return {
    os: 'windows',
    arch: 'x64',
    displayName: 'Windows',
  }
}

// ===== GitHub API =====
const GITHUB_REPO = 'vishnukv64/otaku'
const GITHUB_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`

// Asset patterns for matching
const assetPatterns = {
  windowsSetup: /_x64-setup\.exe$/,
  windowsMsi: /_x64_en-US\.msi$/,
  macIntel: /_x64\.dmg$/,
  macArm: /_aarch64\.dmg$/,
  linuxAppImage: /\.AppImage$/,
  linuxDeb: /\.deb$/,
  linuxRpm: /\.rpm$/,
  androidApk: /_aarch64\.apk$/,
}

// Fetch latest release from GitHub
async function fetchLatestRelease() {
  try {
    const response = await fetch(GITHUB_API_URL)
    if (!response.ok) {
      throw new Error(`GitHub API error: ${response.status}`)
    }
    const data = await response.json()
    return {
      version: data.tag_name.replace('v', ''),
      assets: data.assets.map((asset) => ({
        name: asset.name,
        size: asset.size,
        downloadUrl: asset.browser_download_url,
      })),
    }
  } catch (error) {
    console.error('Error fetching release:', error)
    return null
  }
}

// Match asset based on OS and architecture
function matchAsset(os, arch, assets) {
  let pattern

  switch (os) {
    case 'windows':
      // Prefer setup.exe over MSI
      pattern = assetPatterns.windowsSetup
      let asset = assets.find((a) => pattern.test(a.name))
      if (!asset) {
        pattern = assetPatterns.windowsMsi
        asset = assets.find((a) => pattern.test(a.name))
      }
      return asset

    case 'mac':
      pattern = arch === 'aarch64' ? assetPatterns.macArm : assetPatterns.macIntel
      return assets.find((a) => pattern.test(a.name))

    case 'linux':
      // Prefer AppImage (universal)
      pattern = assetPatterns.linuxAppImage
      let linuxAsset = assets.find((a) => pattern.test(a.name))
      if (!linuxAsset) {
        pattern = assetPatterns.linuxDeb
        linuxAsset = assets.find((a) => pattern.test(a.name))
      }
      if (!linuxAsset) {
        pattern = assetPatterns.linuxRpm
        linuxAsset = assets.find((a) => pattern.test(a.name))
      }
      return linuxAsset

    case 'android':
      return assets.find((a) => assetPatterns.androidApk.test(a.name))

    default:
      return null
  }
}

// Get all download options
function getAllDownloadOptions(assets) {
  return {
    windowsSetup: assets.find((a) => assetPatterns.windowsSetup.test(a.name)),
    windowsMsi: assets.find((a) => assetPatterns.windowsMsi.test(a.name)),
    macIntel: assets.find((a) => assetPatterns.macIntel.test(a.name)),
    macArm: assets.find((a) => assetPatterns.macArm.test(a.name)),
    linuxAppImage: assets.find((a) => assetPatterns.linuxAppImage.test(a.name)),
    linuxDeb: assets.find((a) => assetPatterns.linuxDeb.test(a.name)),
    linuxRpm: assets.find((a) => assetPatterns.linuxRpm.test(a.name)),
    androidApk: assets.find((a) => assetPatterns.androidApk.test(a.name)),
  }
}

// Format file size
function formatSize(bytes) {
  if (bytes === 0) return '0 Bytes'
  const k = 1024
  const sizes = ['Bytes', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i]
}

// ===== Download links =====
// The hero button gets the visitor's own build; each platform card (data-dl) gets that
// platform's file. Without the API (offline, rate limit) every link keeps its fallback:
// the releases/latest page, and the hero button scrolls to the download section.
function assetFor(key, arch, options) {
  switch (key) {
    case 'mac':
      return arch === 'x64'
        ? options.macIntel || options.macArm
        : options.macArm || options.macIntel
    case 'windows':
      return options.windowsSetup || options.windowsMsi
    case 'linux':
      return options.linuxAppImage || options.linuxDeb || options.linuxRpm
    case 'android':
      return options.androidApk
    default:
      return null
  }
}

function wireDownloads(release, os, arch, displayName) {
  const options = getAllDownloadOptions(release.assets)

  document.querySelectorAll('[data-dl]').forEach((link) => {
    const asset = assetFor(link.dataset.dl, arch, options)
    if (asset) {
      link.href = asset.downloadUrl
      link.title = `${asset.name} (${formatSize(asset.size)})`
    }
  })

  const primary = matchAsset(os, arch, release.assets)
  const info = document.getElementById('download-info')
  if (primary) {
    document.getElementById('download-btn').href = primary.downloadUrl
    document.getElementById('download-text').textContent = `Download for ${displayName}`
    info.textContent = `Version ${release.version} · ${formatSize(primary.size)}`
    if (os === 'mac') info.textContent += ' · or use Homebrew below'
  } else {
    info.textContent = `Version ${release.version}`
  }
}

// ===== Page behaviour =====
function setupCopyButtons() {
  document.querySelectorAll('.copy').forEach((button) =>
    button.addEventListener('click', async () => {
      const label = button.querySelector('span')
      try {
        await navigator.clipboard.writeText(button.dataset.copy)
        label.textContent = 'Copied'
      } catch {
        label.textContent = 'Select and copy'
      }
      setTimeout(() => {
        label.textContent = 'Copy'
      }, 1800)
    })
  )
}

function setupReveal() {
  const items = document.querySelectorAll('[data-reveal]')
  const animate =
    'IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!animate) {
    items.forEach((item) => item.classList.add('in'))
    return
  }
  const observer = new IntersectionObserver(
    (entries) =>
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in')
          observer.unobserve(entry.target)
        }
      }),
    { rootMargin: '0px 0px -10% 0px' }
  )
  items.forEach((item) => observer.observe(item))
}

// ===== Initialize =====
async function init() {
  setupCopyButtons()
  setupReveal()

  const { os, arch, displayName } = detectOS()
  const release = await fetchLatestRelease()
  if (!release) return // fallback links already point at the releases page

  document.getElementById('version-badge').textContent =
    `Version ${release.version} for macOS, iOS, Android, Windows and Linux`
  wireDownloads(release, os, arch, displayName)
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init)
} else {
  init()
}
