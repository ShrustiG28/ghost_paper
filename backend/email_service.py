import os
import smtplib
import ssl
from email.message import EmailMessage
from typing import Any


def dispatch_setter_credentials(
    recipient: str, setter_id: str, password: str
) -> dict[str, Any]:
    smtp_host = os.getenv("SMTP_HOST")
    if not smtp_host:
        return {
            "status": "SIMULATED",
            "recipient": recipient,
            "subject": "GHOST PAPER setter portal credentials",
            "body": (
                f"Your setter account is active.\nSetter ID: {setter_id}\n"
                f"Temporary password: {password}\nPlease change it after sign-in."
            ),
        }

    message = EmailMessage()
    message["Subject"] = "GHOST PAPER setter portal credentials"
    message["From"] = os.getenv("SMTP_FROM", "no-reply@ghost-paper.local")
    message["To"] = recipient
    message.set_content(
        f"Your setter account is active.\nSetter ID: {setter_id}\n"
        f"Temporary password: {password}\nPlease change it after sign-in."
    )
    try:
        with smtplib.SMTP(
            smtp_host, int(os.getenv("SMTP_PORT", "587")), timeout=10
        ) as client:
            client.starttls(context=ssl.create_default_context())
            username = os.getenv("SMTP_USERNAME")
            password_env = os.getenv("SMTP_PASSWORD")
            if username and password_env:
                client.login(username, password_env)
            client.send_message(message)
    except (OSError, smtplib.SMTPException) as error:
        return {
            "status": "FAILED",
            "recipient": recipient,
            "subject": message["Subject"],
            "body": message.get_content(),
            "error": str(error),
        }
    return {
        "status": "SENT",
        "recipient": recipient,
        "subject": message["Subject"],
        "body": message.get_content(),
    }
