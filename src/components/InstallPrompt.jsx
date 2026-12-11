import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import "./installPrompt.css";

const DISMISSED_KEY = "lynlou-install-prompt-dismissed";

export default function InstallPrompt() {
  const [isOpen, setIsOpen] = useState(false);
  const [installEvent, setInstallEvent] = useState(null);
  const [showInstructions, setShowInstructions] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;

    if (!isStandalone && localStorage.getItem(DISMISSED_KEY) !== "true") {
      const timer = window.setTimeout(() => setIsOpen(true), 700);
      return () => window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    function handleBeforeInstallPrompt(event) {
      event.preventDefault();
      setInstallEvent(event);
    }

    function handleAppInstalled() {
      setInstallEvent(null);
      setIsOpen(false);
      localStorage.setItem(DISMISSED_KEY, "true");
    }

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  function dismissPrompt() {
    localStorage.setItem(DISMISSED_KEY, "true");
    setIsOpen(false);
  }

  async function handleInstall() {
    if (!installEvent) {
      setShowInstructions(true);
      return;
    }

    try {
      await installEvent.prompt();
      const choice = await installEvent.userChoice;
      setInstallEvent(null);

      if (choice.outcome === "accepted") {
        dismissPrompt();
      } else {
        setShowInstructions(true);
      }
    } catch (error) {
      console.error("Unable to start app installation:", error);
      setShowInstructions(true);
    }
  }

  if (!isOpen) return null;

  const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

  return (
    <div className="install-prompt-backdrop">
      <section
        className="install-prompt"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-prompt-title"
      >
        <button
          className="install-prompt-close"
          type="button"
          aria-label="Close install prompt"
          onClick={dismissPrompt}
        >
          <X size={20} />
        </button>
        <img
          className="install-prompt-logo"
          src="/lynlou-logo.png"
          alt="LYNLOU Skin Essentials"
        />
        <p className="install-prompt-eyebrow">LYNLOU SKIN ESSENTIALS</p>
        <h2 id="install-prompt-title">Keep us close</h2>
        <p className="install-prompt-copy">
          Install the app for quicker access to your member account and orders.
        </p>
        {showInstructions && (
          <p className="install-prompt-instructions">
            {isIOS
              ? "Tap Share in your browser, then choose Add to Home Screen."
              : "Open your browser menu and choose Install app or Add to Home Screen."}
          </p>
        )}
        {(!showInstructions || installEvent) && (
          <button
            className="install-prompt-action"
            type="button"
            onClick={handleInstall}
          >
            <Download size={18} />
            Install app
          </button>
        )}
        <button
          className="install-prompt-later"
          type="button"
          onClick={dismissPrompt}
        >
          Not now
        </button>
      </section>
    </div>
  );
}
