import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import {
  collection,
  onSnapshot,
  query,
  where,
  doc,
  updateDoc,
  serverTimestamp,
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
  FileBarChart,
  Camera,
  Mail,
  Phone,
  ShieldCheck,
} from "lucide-react";


import { useAuth } from "../context/AuthContext";
import { db } from "../firebase";
import {
  ACTIVITY_READ_STATE_EVENT,
  activityReadStorageKey,
  getViewedActivityIds,
} from "../utils/activityReadState";

import {
  REWARD_READ_STATE_EVENT,
  rewardReadStorageKey,
  getViewedRewardIds,
} from "../utils/rewardReadState";

import AdminInvitePush from "../pages/admin/AdminInvitePush";
import MemberRewardPush from "../pages/member/MemberRewardPush";
import "../styles/sidebar.css";

async function compressProfilePhoto(file) {
  if (!/^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.type) || file.size > 20 * 1024 * 1024) {
    throw new Error("Choose a supported image up to 20 MB.");
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const context = canvas.getContext("2d");
    if (!context || !image.naturalWidth || !image.naturalHeight) {
      throw new Error("Cannot decode this photo.");
    }

    const side = Math.min(image.naturalWidth, image.naturalHeight);
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 256, 256);
    context.drawImage(
      image,
      (image.naturalWidth - side) / 2,
      (image.naturalHeight - side) / 2,
      side,
      side,
      0,
      0,
      256,
      256
    );

    for (const quality of [0.85, 0.7, 0.5, 0.3]) {
      const result = canvas.toDataURL("image/jpeg", quality);
      if (result.startsWith("data:image/jpeg;base64,") && result.length <= 120000) {
        return result;
      }
    }

    throw new Error("Photo is too large after compression. Try another photo.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

const safePhoto = value => typeof value === "string" && value.length <= 120000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : "";

// Render the saved photo directly, as in MemberDashboard.
function SidebarAvatar({ photo, initial, alt, className = "" }) {
  return photo ? (
    <img src={photo} alt={alt}
      className={`${className} sidebar-member-photo`.trim()}
      style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", objectPosition: "center" }}
      onError={() => console.error("Sidebar: saved profile image could not be rendered.")}
    />
  ) : (
    <span style={{ color: "#957322", fontWeight: 700, fontSize: "24px" }} aria-hidden="true">{initial}</span>
  );
}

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
  {
    name: "Rewards",
    path: "/admin/rewards",
    icon: Gift,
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
    name: "My Order History",
    path: "/member/my-order",
    icon: ClipboardList,
  },
  {
  name: "Team Order Summary",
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

  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const logoutLock = useRef(false);
  const logoutDialog = useRef(null);

  useEffect(() => {
    if (!isLoggingOut) return;
    const dialog = logoutDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, [isLoggingOut]);

  const [liveProfile, setLiveProfile] = useState(null);
  const [profileDialogUid, setProfileDialogUid] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoErrorState, setPhotoErrorState] = useState(null);
  const [photoNoticeState, setPhotoNoticeState] = useState(null);
  const photoInput = useRef(null);
  const activeUid = useRef(null);
  const photoLock = useRef(false);
  const profileOpen = role === "admin" && profileDialogUid === user?.uid;
  const photoError =
    photoErrorState?.uid === user?.uid ? photoErrorState.message : "";
  const photoNotice =
    photoNoticeState?.uid === user?.uid ? photoNoticeState.message : "";

  useEffect(() => {
    activeUid.current = user?.uid || null;
    setLiveProfile(null);

    if (!user?.uid || (role !== "admin" && role !== "member")) return;

    const uid = user.uid;
    let active = true;
    const unsubscribe = onSnapshot(
      doc(db, "users", uid),
      (snapshot) => {
        if (!active) return;
        if (snapshot.exists() && snapshot.data().role === role &&
            (role !== "member" || snapshot.data().blocked !== true)) {
          setLiveProfile({ ...snapshot.data(), uid });
        } else {
          setLiveProfile(null);
        }
      },
      (error) => {
        if (!active) return;
        console.error("Profile photo loading error:", error);
        setLiveProfile(null);
      }
    );

    return () => {
      active = false;
      if (activeUid.current === uid) activeUid.current = null;
      unsubscribe();
    };
  }, [user?.uid, role]);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !photoLock.current) setProfileDialogUid(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [profileOpen]);

  const currentProfile = liveProfile?.uid === user?.uid &&
    liveProfile?.role === role ? liveProfile : null;
  const photo = safePhoto(currentProfile?.profilePhoto);
  const initial = (currentProfile?.name?.trim() || "User").charAt(0).toUpperCase();

  const [notificationCounts, setNotificationCounts] = useState({
    uid: null,
    orders: null,
    members: null,
    teamOrders: null,
    activities: null,
    rewards: null,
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
          : { uid, orders: null, members: null, teamOrders: null, activities: null, rewards: null }),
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

      let rewardIds = null;
      const updateUnreadRewards = () => {
        if (!rewardIds) return;
        const viewed = getViewedRewardIds(uid);
        updateCount("rewards", rewardIds.filter(id => !viewed.has(id)).length);
      };
      const refreshViewedRewards = event => {
        if (event.detail?.uid === uid) updateUnreadRewards();
      };
      const refreshRewardStorage = event => {
        if (event.key === rewardReadStorageKey(uid) || event.key === null) {
          updateUnreadRewards();
        }
      };
      window.addEventListener(REWARD_READ_STATE_EVENT, refreshViewedRewards);
      window.addEventListener("storage", refreshRewardStorage);
      subscriptions.push(onSnapshot(
        query(collection(db, "rewards"), where("memberId", "==", uid)),
        snapshot => {
          if (!active) return;
          rewardIds = snapshot.docs.map(reward => reward.id);
          updateUnreadRewards();
        },
        error => {
          console.error("Sidebar unread rewards listener:", error);
          rewardIds = null;
          updateCount("rewards", null);
        }
      ));
      subscriptions.push(() => {
        window.removeEventListener(REWARD_READ_STATE_EVENT, refreshViewedRewards);
        window.removeEventListener("storage", refreshRewardStorage);
      });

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
        ? [currentNotificationCounts?.teamOrders, currentNotificationCounts?.activities, currentNotificationCounts?.rewards]
        : [];
    const total = counts.reduce(
      (sum, count) => sum + (typeof count === "number" ? count : 0),
      0
    );
    onNotificationCountChange(total);
  }, [currentNotificationCounts, onNotificationCountChange, role]);

  const handleLogout = async () => {
    if (logoutLock.current) return;
    logoutLock.current = true;
    setIsLoggingOut(true);

    try {
      await logout();
    } catch (error) {
      console.error(error);
      alert("Unable to logout. Please try again.");
    } finally {
      logoutLock.current = false;
      setIsLoggingOut(false);
    }
  };

  const uploadProfilePhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || role !== "admin" || !user?.uid || photoLock.current) return;

    const uid = user.uid;
    photoLock.current = true;
    setPhotoBusy(true);
    setPhotoErrorState(null);
    setPhotoNoticeState(null);

    try {
      const profilePhoto = await compressProfilePhoto(file);
      if (activeUid.current !== uid) return;

      await updateDoc(doc(db, "users", uid), {
        profilePhoto,
        updatedAt: serverTimestamp(),
      });

      if (activeUid.current === uid) {
        setPhotoNoticeState({ uid, message: "Profile picture saved." });
      }
    } catch (error) {
      console.error("Profile photo update error:", error);
      if (activeUid.current === uid) {
        setPhotoErrorState({
          uid,
          message: error.code === "permission-denied"
            ? "Permission denied. Check the Firestore profile photo update rule."
            : error.message || "Unable to save the profile picture.",
        });
      }
    } finally {
      photoLock.current = false;
      setPhotoBusy(false);
    }
  };

  const formattedCreatedAt = profile?.createdAt?.toDate
    ? profile.createdAt.toDate().toLocaleDateString()
    : "";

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

        {role === "admin" ? (
          <button
            type="button"
            className="sidebar-profile sidebar-profile-button"
            onClick={() => {
              setPhotoErrorState(null);
              setPhotoNoticeState(null);
              setProfileDialogUid(user?.uid);
            }}
            aria-haspopup="dialog"
          >
            <div className="profile-avatar">
              <SidebarAvatar photo={photo} initial={initial} alt="" className="sidebar-profile-logo" />
            </div>
            <div className="profile-info">
              <strong>{currentProfile?.name || profile?.name || "User"}</strong>
              <small>{user?.email}</small>
              <span className="role-badge">{role}</span>
            </div>
            <span className="profile-open-hint">View profile</span>
          </button>
        ) : (
          <div className="sidebar-profile">
          <div className="profile-avatar">
  <SidebarAvatar photo={photo} initial={initial} alt="Profile avatar" className="sidebar-profile-logo" />
</div>

          <div className="profile-info">
            <strong>
              {currentProfile?.name || profile?.name || "User"}
            </strong>

            <small>{user?.email}</small>

            <span className="role-badge">
              {role}
            </span>
          </div>
          </div>
        )}

        {user?.uid && (role === "admin" || role === "member") && (
          <div style={{ margin: "8px 12px 10px", minWidth: 0, flexShrink: 0 }}>
            {role === "admin" ? (
              <AdminInvitePush key={user.uid} user={user} />
            ) : (
              <MemberRewardPush key={user.uid} user={user} />
            )}
          </div>
        )}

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
                : link.path === "/member/rewards"
                ? currentNotificationCounts?.rewards
                : null;
            const notificationLabel =
              link.path === "/member/activity" || link.path === "/member/rewards"
                ? "unread" : "pending";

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
            type="button"
            className="logout-btn"
            onClick={handleLogout}
            disabled={isLoggingOut}
            aria-busy={isLoggingOut}
          >
            <LogOut size={19} />
            {isLoggingOut ? "Logging out..." : "Logout"}
          </button>
        </div>
      </aside>
      {isLoggingOut && createPortal(
        <>
          <style>{`
            .lynlou-logout-dialog {
              position: fixed;
              inset: 0;
              margin: auto;
              box-sizing: border-box;
              width: min(320px, calc(100% - 32px));
              border: 1px solid #e8d3a2;
              border-radius: 20px;
              padding: 32px 24px;
              color: #4a2c3a;
              background: #fffdf9;
              box-shadow: 0 18px 60px rgba(74, 44, 58, .22);
              text-align: center;
              outline: none;
            }
            .lynlou-logout-dialog::backdrop {
              background: rgba(45, 22, 35, .48);
              backdrop-filter: blur(3px);
            }
            .lynlou-logout-spinner {
              display: block;
              width: 48px;
              height: 48px;
              box-sizing: border-box;
              margin: 0 auto 20px;
              border: 4px solid #f1d9e4;
              border-top-color: #b80961;
              border-right-color: #c9a24d;
              border-radius: 50%;
              animation: lynlouLogoutSpin .8s linear infinite;
            }
            @keyframes lynlouLogoutSpin {
              to { transform: rotate(360deg); }
            }
            @media (prefers-reduced-motion: reduce) {
              .lynlou-logout-spinner { animation: none; }
            }
          `}</style>
          <dialog
            ref={logoutDialog}
            className="lynlou-logout-dialog"
            aria-labelledby="lynlou-logout-title"
            aria-describedby="lynlou-logout-message"
            onCancel={(event) => event.preventDefault()}
          >
            <div role="status" aria-live="polite">
              <span className="lynlou-logout-spinner" aria-hidden="true" />
              <h2 id="lynlou-logout-title" style={{ margin: "0 0 8px", fontSize: 23, color: "#b80961" }}>
                Logging out...
              </h2>
              <p id="lynlou-logout-message" style={{ margin: 0, fontSize: 14, color: "#8b6b79" }}>
                Please wait a moment.
              </p>
            </div>
          </dialog>
        </>,
        document.body
      )}
      {profileOpen && role === "admin" && createPortal(
        <div
          className="admin-profile-overlay"
          onClick={() => {
            if (!photoBusy) setProfileDialogUid(null);
          }}
        >
          <section
            className="admin-profile-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-profile-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="admin-profile-header">
              <div>
                <span>ACCOUNT</span>
                <h2 id="admin-profile-title">My Profile</h2>
              </div>
              <button
                type="button"
                className="admin-profile-close"
                onClick={() => setProfileDialogUid(null)}
                aria-label="Close profile"
                disabled={photoBusy}
              >
                <X size={21} />
              </button>
            </header>

            <div className="admin-profile-photo">
              <div className="admin-profile-avatar" style={{ display: "grid", placeItems: "center" }}>
                <SidebarAvatar photo={photo} initial={initial} alt={`${currentProfile?.name || profile?.name || "Admin"} profile`} />
              </div>
              <strong>{currentProfile?.name || profile?.name || "User"}</strong>
              <span>Administrator</span>
              <input
                ref={photoInput}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif,image/heic,image/heif"
                onChange={uploadProfilePhoto}
                hidden
              />
              <button
                type="button"
                className="admin-profile-upload"
                onClick={() => photoInput.current?.click()}
                disabled={photoBusy}
              >
                <Camera size={16} />
                {photoBusy ? "Compressing and saving..." : "Upload profile picture"}
              </button>
              <small className="admin-profile-photo-hint">
                Images are cropped and compressed before saving.
              </small>
            </div>

            {photoError && <p className="admin-profile-message error" role="alert">{photoError}</p>}
            {photoNotice && <p className="admin-profile-message success" role="status">{photoNotice}</p>}

            <div className="admin-profile-details">
              <div>
                <Mail size={17} aria-hidden="true" />
                <span><small>Email</small><strong>{user?.email || "Not provided"}</strong></span>
              </div>
              <div>
                <Phone size={17} aria-hidden="true" />
                <span><small>Phone number</small><strong>{currentProfile?.phoneNumber || profile?.phoneNumber || "Not provided"}</strong></span>
              </div>
              <div>
                <ShieldCheck size={17} aria-hidden="true" />
                <span><small>Account type</small><strong>Administrator</strong></span>
              </div>
              {formattedCreatedAt && (
                <div>
                  <Flower2 size={17} aria-hidden="true" />
                  <span><small>Member since</small><strong>{formattedCreatedAt}</strong></span>
                </div>
              )}
            </div>
          </section>
        </div>,
        document.body
      )}
    </>
  );
}