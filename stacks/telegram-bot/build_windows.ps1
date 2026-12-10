# Builds a single Windows executable (dist/main.exe). Needs `pip install -r requirements.txt pyinstaller`.
python -m PyInstaller --noconfirm main.spec
