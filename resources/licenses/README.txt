Third-party notices for the Saywave application

The packaged application installs this directory at Contents/Resources/licenses.
THIRD-PARTY-NOTICES.txt lists the production packages and copies the license files from
a matching local installation. If a published package has no license file, the notice
records the MIT declaration in its package metadata and supplies the full MIT terms.
THIRD-PARTY-NOTICES.txt also includes Electron's MIT LICENSE. ELECTRON-CHROMIUM-LICENSES.html
is an exact copy of the Chromium notices file from the matching Electron distribution.

generate-notices.mjs rebuilds both notice files from a matching local installation and
packaged app. It is a release helper and is not included in the installed application.

The build puts this directory outside app.asar so users can read it in the installed
application.
