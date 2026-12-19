// electron-builder's configuration for Octabrix for desktop.
//
//   npx electron-builder --dir --publish never     (quick, for tests)
//   npm run dist                                   (installers for this OS)
//
// The release workflow (.github/workflows/release.yml) builds Windows, macOS and Linux and puts
// the files on the GitHub release. The game's files come from client/dist (built first).
// Unsigned: Windows warns about an unknown publisher, macOS wants right-click > Open the first time.

module.exports = {
  appId: 'xyz.viosarcade.octabrix',
  productName: 'Octabrix',
  artifactName: 'Octabrix-${version}-${os}-${arch}.${ext}',
  directories: { output: 'dist' },
  files: ['main.js', 'icon.png', 'package.json'],
  extraResources: [{ from: '../../client/dist', to: 'game', filter: ['**/*', '!sw.js'] }],
  icon: 'icon.png',
  publish: null,
  win: { target: [{ target: 'nsis', arch: ['x64'] }, { target: 'zip', arch: ['x64'] }] },
  nsis: { oneClick: true, perMachine: false, deleteAppDataOnUninstall: false, artifactName: 'Octabrix-${version}-windows-setup.${ext}' },
  mac: { target: [{ target: 'dmg', arch: ['universal'] }, { target: 'zip', arch: ['universal'] }], category: 'public.app-category.games' },
  linux: { target: [{ target: 'AppImage', arch: ['x64'] }, { target: 'deb', arch: ['x64'] }], category: 'Game', maintainer: 'Octabrix' },
};
