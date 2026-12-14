import { NavLink } from "react-router-dom";

import {
  LayoutDashboard,
  Users,
  Package,
  ShoppingCart,
  ChartNoAxesCombined,
  ClipboardList,
  UserPlus,
  Gift,
  LogOut,
  X,
  Flower2,
} from "lucide-react";

import { useAuth } from "../context/AuthContext";

import "../styles/sidebar.css";

const adminLinks = [
  {
    name: "Admin Dashboard",
    path: "/admin/dashboard",
    icon: LayoutDashboard,
  },
  {
    name: "Manage Member",
    path: "/admin/manage-member",
    icon: Users,
  },
  {
    name: "Products",
    path: "/admin/products",
    icon: Package,
  },
  {
    name: "Packages",
    path: "/admin/packages",
    icon: Gift,
  },
  {
    name: "Orders",
    path: "/admin/orders",
    icon: ShoppingCart,
  },
  {
    name: "Sales",
    path: "/admin/sales",
    icon: ChartNoAxesCombined,
  },
];

const memberLinks = [
  {
    name: "Member Dashboard",
    path: "/member/dashboard",
    icon: LayoutDashboard,
  },
  {
    name: "Place Order",
    path: "/member/place-order",
    icon: ShoppingCart,
  },
  {
    name: "My Order",
    path: "/member/my-order",
    icon: ClipboardList,
  },
  {
  name: "Team Orders",
  path: "/member/orders",
  icon: ClipboardList,
  },
  {
    name: "Invite Member",
    path: "/member/invite-member",
    icon: UserPlus,
  },
  {
    name: "Rewards",
    path: "/member/rewards",
    icon: Gift,
  },
];

export default function Sidebar({
  isOpen,
  onClose,
}) {
  const { user, role, profile, logout } = useAuth();

  const links =
    role === "admin"
      ? adminLinks
      : role === "member"
      ? memberLinks
      : [];

  const handleLogout = async () => {
    try {
      await logout();
    } catch (error) {
      console.error(error);
      alert("Unable to logout. Please try again.");
    }
  };

  return (
    <>
      {isOpen && (
        <div
          className="sidebar-overlay"
          onClick={onClose}
        />
      )}

      <aside
        className={`sidebar ${isOpen ? "open" : ""}`}
      >
        <div className="sidebar-header">
  <div className="sidebar-brand">

    <div>
      <h2>Lynlou Skin Essentials</h2>
      <span>Luxury Beauty & Wellness</span>
    </div>
  </div>

  <button
    className="sidebar-close"
    onClick={onClose}
    aria-label="Close sidebar"
  >
    <X size={22} />
  </button>
</div>

        <div className="sidebar-profile">
          <div className="profile-avatar">
          <img
            src={`${import.meta.env.BASE_URL}lynlou-logo.png`}
            alt="Lynlou Skin Essentials Logo"
            className="sidebar-profile-logo"
          />
        </div>

          <div className="profile-info">
            <strong>
              {profile?.name || "User"}
            </strong>

            <small>{user?.email}</small>

            <span className="role-badge">
              {role}
            </span>
          </div>
        </div>

        <div className="sidebar-label">
          MAIN MENU
        </div>

        <nav className="sidebar-nav">
          {links.map((link) => {
            const Icon = link.icon;

            return (
              <NavLink
                key={link.path}
                to={link.path}
                onClick={onClose}
                className={({ isActive }) =>
                  `sidebar-link ${
                    isActive ? "active" : ""
                  }`
                }
              >
                <Icon size={19} />
                <span>{link.name}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <button
            className="logout-btn"
            onClick={handleLogout}
          >
            <LogOut size={19} />
            Logout
          </button>
        </div>
      </aside>
    </>
  );
}