### Changed

- Sync `main` to upstream OpenBot v0.81.3 with fork Auto model routing on top.
- Hosted servers check for and download updates from this fork's GitHub Releases, so the update
  shown in OpenBot is one the server can install.

### Added

- Fork release workflow that repacks the official arm64 AppImage with the fork's app code and
  publishes the release that hosted servers update from.
