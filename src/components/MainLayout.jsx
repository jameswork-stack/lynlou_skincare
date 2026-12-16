import { useState } from "react";
import { Outlet } from "react-router-dom";
import { Menu } from "lucide-react";

import Sidebar from "./Sidebar";
import { useAuth } from "../context/AuthContext";

import "../styles/layout.css";

export default function MainLayout() {
  const { profile, role } = useAuth();

  const [isSidebarOpen, setIsSidebarOpen] =
    useState(false);
  const [notificationCount, setNotificationCount] = useState(0);

  return (
    <div className="main-layout">
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        onNotificationCountChange={setNotificationCount}
      />

      <div className="main-content">
        <header className="content-header">
          <div className="header-left">
            <button
              className="menu-btn"
              aria-label={
                notificationCount > 0
                  ? `Open sidebar, ${notificationCount} notifications`
                  : "Open sidebar"
              }
              onClick={() => setIsSidebarOpen(true)}
            >
              <Menu size={24} />
              {notificationCount > 0 && (
                <span className="menu-notification" aria-hidden="true">
                  {notificationCount > 99 ? "99+" : notificationCount}
                </span>
              )}
            </button>

            <h3>Lynlou Skin Essentials</h3>
          </div>

          <div className="header-user">
            <strong>
              {profile?.name || "User"}
            </strong>

            <span>{role}</span>
          </div>
        </header>

        <main className="page-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}