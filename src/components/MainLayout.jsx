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

  return (
    <div className="main-layout">
      <Sidebar
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
      />

      <div className="main-content">
        <header className="content-header">
          <div className="header-left">
            <button
              className="menu-btn"
              aria-label="Open sidebar"
              onClick={() => setIsSidebarOpen(true)}
            >
              <Menu size={24} />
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