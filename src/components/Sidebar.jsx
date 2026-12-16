import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import {
  collection,
  onSnapshot,
  query,
  where,
  doc,
} from "firebase/firestore";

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
  FileBarChart
} from "lucide-react";


import { useAuth } from "../context/AuthContext";
import { db } from "../firebase";
import {
  ACTIVITY_READ_STATE_EVENT,
  activityReadStorageKey,
  getViewedActivityIds,
} from "../utils/activityReadState";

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
    name: "Activity",
    path: "/admin/activity",
    icon: ClipboardList,
  },
  {
    name: "Sales",
    path: "/admin/sales",
    icon: ChartNoAxesCombined,
  },
  {
    name: "Report",
    path: "/admin/report",
    icon: FileBarChart,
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
    name: "Activity",
    path: "/member/activity",
    icon: ClipboardList,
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
  onNotificationCountChange,
}) {
  const { user, role, profile, logout } = useAuth();
  const defaultAvatar = `${import.meta.env.BASE_URL}lynlou-logo.png`;

const [memberPhoto, setMemberPhoto] = useState(null);

useEffect(() => {
  setMemberPhoto(null);

  if (!user?.uid || role !== "member") return;

  const uid = user.uid;

  const unsubscribe = onSnapshot(
    doc(db, "users", uid),
    (snapshot) => {
      const data = snapshot.data();
      const photo = data?.profilePhoto;

      setMemberPhoto({
        uid,
        photo:
          snapshot.exists() &&
          data?.role === "member" &&
          data?.blocked !== true &&
          typeof photo === "string" &&
          photo.startsWith("data:image/jpeg;base64,")
            ? photo
            : "",
      });
    },
    (error) => {
      console.error("Profile photo loading error:", error);
      setMemberPhoto(null);
    }
  );

  return () => unsubscribe();
}, [user?.uid, role]);

const avatarSrc =
  role === "member" &&
  memberPhoto?.uid === user?.uid &&
  memberPhoto?.photo
    ? memberPhoto.photo
    : defaultAvatar;

  const [notificationCounts, setNotificationCounts] = useState({
    uid: null,
    orders: null,
    members: null,
    teamOrders: null,
    activities: null,
  });

  const links =
    role === "admin"
      ? adminLinks
      : role === "member"
      ? memberLinks
      : [];

  useEffect(() => {
    if (!user?.uid || (role !== "admin" && role !== "member")) return;

    const uid = user.uid;
    let active = true;
    const updateCount = (key, value) => {
      if (!active) return;
      setNotificationCounts((current) => ({
        ...(current.uid === uid
          ? current
          : { uid, orders: null, members: null, teamOrders: null, activities: null }),
        [key]: value,
      }));
    };

    const subscriptions = [];
    if (role === "admin") {
      const subscribeToPendingCount = (key, collectionName) =>
        onSnapshot(
          query(
            collection(db, collectionName),
            where("status", "==", "pending")
          ),
          (snapshot) => updateCount(
            key,
            collectionName === "orders"
              ? snapshot.docs.filter((order) => !order.data().leaderId).length
              : snapshot.size
          ),
          (error) => {
            console.error(`Sidebar pending ${collectionName} listener:`, error);
            updateCount(key, null);
          }
        );

      subscriptions.push(subscribeToPendingCount("orders", "orders"));
      subscriptions.push(subscribeToPendingCount("members", "memberInvites"));
    } else {
      subscriptions.push(
        onSnapshot(
          query(collection(db, "orders"), where("leaderId", "==", uid)),
          (snapshot) =>
            updateCount(
              "teamOrders",
              snapshot.docs.filter((order) => order.data().status === "pending").length
            ),
          (error) => {
            console.error("Sidebar pending team orders listener:", error);
            updateCount("teamOrders", null);
          }
        )
      );

      let activityIds = [];
      const updateUnreadActivities = () => {
        const viewedIds = getViewedActivityIds(uid);
        updateCount(
          "activities",
          activityIds.filter((id) => !viewedIds.has(id)).length
        );
      };
      const refreshViewedActivities = (event) => {
        if (event.detail?.uid === uid) updateUnreadActivities();
      };
      const refreshFromStorage = (event) => {
        if (event.key === activityReadStorageKey(uid)) updateUnreadActivities();
      };
      window.addEventListener(ACTIVITY_READ_STATE_EVENT, refreshViewedActivities);
      window.addEventListener("storage", refreshFromStorage);
      subscriptions.push(
        onSnapshot(
          collection(db, "activities"),
          (snapshot) => {
            activityIds = snapshot.docs.map((activity) => activity.id);
            updateUnreadActivities();
          },
          (error) => {
            console.error("Sidebar unread activities listener:", error);
            updateCount("activities", null);
          }
        )
      );
      subscriptions.push(() => {
        window.removeEventListener(ACTIVITY_READ_STATE_EVENT, refreshViewedActivities);
        window.removeEventListener("storage", refreshFromStorage);
      });
    }

    return () => {
      active = false;
      subscriptions.forEach((unsubscribe) => unsubscribe());
    };
  }, [role, user?.uid]);

  const currentNotificationCounts =
    notificationCounts.uid === user?.uid
      ? notificationCounts
      : null;

  useEffect(() => {
    const counts =
      role === "admin"
        ? [currentNotificationCounts?.orders, currentNotificationCounts?.members]
        : role === "member"
        ? [currentNotificationCounts?.teamOrders, currentNotificationCounts?.activities]
        : [];
    const total = counts.reduce(
      (sum, count) => sum + (typeof count === "number" ? count : 0),
      0
    );
    onNotificationCountChange(total);
  }, [currentNotificationCounts, onNotificationCountChange, role]);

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
      <span>Your journey to a more vibrant You starts here!</span>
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
    key={avatarSrc}
    src={avatarSrc}
    alt="Profile avatar"
    className={`sidebar-profile-logo ${
      avatarSrc !== defaultAvatar
        ? "sidebar-member-photo"
        : ""
    }`}
    onError={(e) => {
      if (e.currentTarget.getAttribute("src") !== defaultAvatar) {
        e.currentTarget.src = defaultAvatar;
        e.currentTarget.classList.remove("sidebar-member-photo");
      }
    }}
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
            const notificationCount =
              link.path === "/admin/orders"
                ? currentNotificationCounts?.orders
                : link.path === "/admin/manage-member"
                ? currentNotificationCounts?.members
                : link.path === "/member/orders"
                ? currentNotificationCounts?.teamOrders
                : link.path === "/member/activity"
                ? currentNotificationCounts?.activities
                : null;
            const notificationLabel =
              link.path === "/member/activity" ? "unread" : "pending";

            return (
              <NavLink
                key={link.path}
                to={link.path}
                onClick={onClose}
                aria-label={
                  notificationCount > 0
                    ? `${link.name}, ${notificationCount} ${notificationLabel}`
                    : undefined
                }
                className={({ isActive }) =>
                  `sidebar-link ${
                    isActive ? "active" : ""
                  }`
                }
              >
                <Icon size={19} />
                <span>{link.name}</span>
                {notificationCount > 0 && (
                  <span className="sidebar-notification" aria-hidden="true">
                    {notificationCount > 99 ? "99+" : notificationCount}
                  </span>
                )}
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