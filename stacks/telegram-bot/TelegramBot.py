import asyncio
import os
import threading
from telegram import Update
from telegram.ext import Application, ApplicationBuilder, CommandHandler, ContextTypes, filters, MessageHandler

from DockerManager import DockerManager
from PCManager import PCManager


class TelegramBot:
    def __init__(self):
        self.bot_token = os.getenv("TELEGRAM_BOT_TOKEN")
        self.allowed_users = [int(id.strip()) for id in os.getenv("ALLOWED_USERS", "").split(",") if id.strip()]
        self.pc_manager = PCManager()
        self.docker_manager = DockerManager()
        self._setup_bot()

    def _setup_bot(self) -> None:
        """Initialize the bot application and register handlers."""
        if not self.bot_token:
            raise ValueError("Error: TELEGRAM_BOT_TOKEN is not set in the environment variables.")

        self._app = ApplicationBuilder().token(self.bot_token).post_init(self._start_docker_watcher).build()
        self._register_handlers()

    async def _start_docker_watcher(self, app: Application) -> None:
        """Send container crash/restart alerts to the owner (first id in ALLOWED_USERS) from a background thread."""
        if not self.allowed_users:
            return
        owner = self.allowed_users[0]
        loop = asyncio.get_running_loop()

        def notify(text: str) -> None:
            # shortcut: fire-and-forget, an alert is lost if Telegram is unreachable at that moment
            asyncio.run_coroutine_threadsafe(app.bot.send_message(owner, text), loop)

        threading.Thread(target=self.docker_manager.watch, args=(notify,), daemon=True).start()

    def _register_handlers(self) -> None:
        """Register all command handlers."""
        # Create auth filter
        auth_filter = filters.User(user_id=self.allowed_users)

        self._app.add_handler(CommandHandler("start", self.start, filters=auth_filter))
        self._app.add_handler(CommandHandler("whats_my_ip", self.local_ip, filters=auth_filter))
        self._app.add_handler(CommandHandler("jellyfin_url", self.jellyfin_url, filters=auth_filter))
        self._app.add_handler(CommandHandler("containers", self.containers, filters=auth_filter))

        # Catch-all registered last in group 0, so it only runs when no handler above matched.
        # Allowed users get "unknown command" for typos; everyone else gets "unauthorized".
        self._app.add_handler(MessageHandler(filters.COMMAND & auth_filter, self.unknown_command))
        self._app.add_handler(MessageHandler(filters.COMMAND, self.unauthorized))

    # Handle undefined commands and unauthorized access
    async def unknown_command(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        """Handle commands from allowed users that don't exist."""
        await update.effective_message.reply_text("Unknown command.")

    # Handle unauthorized access attempts
    async def unauthorized(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        """Handle unauthorized access attempts."""
        await update.effective_message.reply_text("⛔ Unauthorized access. This bot is for authorized users only.")

    # /start command handler
    async def start(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        """Handle the /start command."""
        await update.effective_message.reply_text(
            f"Hello {update.effective_user.first_name}! I\'m Yuval\'s home server bot"
        )

    # /whats_my_ip command handler
    async def local_ip(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        """Handle the /whats_my_ip command."""
        ip = self.pc_manager.get_local_ip()
        await update.effective_message.reply_text(f"My local IP address is: {ip}")

    # /jellyfin_url command handler
    async def jellyfin_url(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        """Handle the /jellyfin_url command."""
        ip = self.pc_manager.get_local_ip()
        await update.effective_message.reply_text(f"My Jellyfin URL is: http://{ip}:8096")

    # /containers command handler
    async def containers(self, update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        """Handle the /containers command."""
        # Docker SDK is blocking, keep it off the bot's event loop
        text = await asyncio.to_thread(self.docker_manager.list_containers)
        await update.effective_message.reply_text(text)

    # Start the bot polling
    def run(self) -> None:
        """Start the bot polling."""
        print("Bot is running...")
        # 10 retries with backoff (1s growing to 30s) waits ~1.75 min for the network at boot
        self._app.run_polling(bootstrap_retries=10)