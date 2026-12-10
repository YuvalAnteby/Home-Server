import os
import sys
from dotenv import load_dotenv
from TelegramBot import TelegramBot


def main() -> None:
    """Main entry point for the application."""
    # Load environment variables
    if getattr(sys, 'frozen', False):
        # Running in PyInstaller bundle: .env sits next to the binary, not inside it (keeps the token out of the build)
        dotenv_path = os.path.join(os.path.dirname(sys.executable), ".env")
    else:
        dotenv_path = os.path.join(os.getcwd(), ".env")
    load_dotenv(dotenv_path)

    try:
        # Initialize and start the bot
        bot = TelegramBot()
        bot.run()
    # Exit non-zero so systemd sees the failure and can restart the service
    except ValueError as e:
        sys.exit(str(e))
    except Exception as e:
        sys.exit(f"An unexpected error occurred: {e}")


if __name__ == '__main__':
    main()