# Build Pipeline — Change Log

## 2026-12-07 — Docker image build excludes local, test and docs files
- **Author:** hemanth.a
- **What:** The Docker build now leaves out git history, installed dependencies, logs, tests, docs and notes, deployment manifests, git-hook tooling, the local development env file and editor folders. The image still receives everything the service reads at runtime (source, keys, data files, scripts, production / UAT / QA env files).
- **Why:** Smaller build context and image, faster CI builds, and no dev-only files shipped in the image. Verified by building a throwaway image from the context and listing its contents.
- **QA-Impact:** None — runtime behaviour is unchanged.
- **QA-Release-Note:** none
- **Files:**
  - .dockerignore (updated)
