# Builds a single Linux executable (dist-linux/main) via Docker; PyInstaller can't cross-compile from Windows.
# Uses the same main.spec as the Windows build so the two can't drift apart.
# bookworm = glibc 2.36, so the binary runs on Debian 12+ / Ubuntu 24.04+ / Mint 22+ (Mint 21.x needs a bullseye image).
docker run --rm -v "${PWD}:/src" -w /src python:3.12-slim-bookworm bash -c @'
apt-get update -qq && apt-get install -y -qq binutils &&
pip install -q -r requirements.txt pyinstaller &&
pyinstaller --noconfirm --distpath dist-linux --workpath /tmp/build main.spec
'@
