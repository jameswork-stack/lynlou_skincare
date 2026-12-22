import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";

import {
  AuthProvider,
  useAuth,
} from "./context/AuthContext";

import ProtectedRoute from "./components/ProtectedRoute";
import MainLayout from "./components/MainLayout";
import InstallPrompt from "./components/InstallPrompt";

// LOGIN
import Login from "./pages/Login";

// ADMIN PAGES
import AdminDashboard from "./pages/admin/AdminDashboard";
import ManageMember from "./pages/admin/ManageMember";
import Products from "./pages/admin/Products";
import Orders from "./pages/admin/Orders";
import Sales from "./pages/admin/Sales";
import MemberAccessGuard from "./components/MemberAccessGuard";
import Packages from "./pages/admin/packages";
import Activity from "./pages/admin/Activity";
import Report from "./pages/admin/Report";
import AdminRewards from "./pages/admin/Rewards";

// MEMBER PAGES
import MemberDashboard from "./pages/member/MemberDashboard";
import PlaceOrder from "./pages/member/PlaceOrder";
import MyOrder from "./pages/member/MyOrder";
import InviteMember from "./pages/member/InviteMember";
import Rewards from "./pages/member/Rewards";
import MemberOrders from "./pages/member/Orders";
import MemberActivity from "./pages/member/Activity";

function HomeRedirect() {
  const { user, role, loading } = useAuth();

  if (loading) {
    return (
      <div className="loading-screen">
        Loading...
      </div>
    );
  }

  if (!user || !role) {
    return <Navigate to="/login" replace />;
  }

  if (role === "admin") {
    return (
      <Navigate to="/admin/dashboard" replace />
    );
  }

  if (role === "member") {
    return (
      <Navigate to="/member/dashboard" replace />
    );
  }

  return <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <InstallPrompt />
      <AuthProvider>
        <MemberAccessGuard>
        <Routes>

          {/* DEFAULT ROUTE */}
          <Route
            path="/"
            element={<HomeRedirect />}
          />

          {/* LOGIN */}
          <Route
            path="/login"
            element={<Login />}
          />

          {/* ADMIN PROTECTED ROUTES */}
          <Route
            element={
              <ProtectedRoute
                allowedRoles={["admin"]}
              />
            }
          >
            <Route
              path="/admin"
              element={<MainLayout />}
            >
              <Route
                index
                element={
                  <Navigate to="dashboard" replace />
                }
              />

              <Route
                path="dashboard"
                element={<AdminDashboard />}
              />

              <Route
                path="manage-member"
                element={<ManageMember />}
              />

              <Route
                path="products"
                element={<Products />}
              />

              <Route path="packages"
               element={<Packages />} 
               />

              <Route
                path="orders"
                element={<Orders />}
              />

              <Route path="activity" 
              element={<Activity />} />

              <Route
                path="sales"
                element={<Sales />}
              />

              <Route
                path="report"
                element={<Report />}
              />
               <Route
              path="rewards"
              element={<AdminRewards />}
            />
            </Route>
           
          </Route>

          {/* MEMBER PROTECTED ROUTES */}
          <Route
            element={
              <ProtectedRoute
                allowedRoles={["member"]}
              />
            }
          >
            <Route
              path="/member"
              element={<MainLayout />}
            >
              <Route
                index
                element={
                  <Navigate to="dashboard" replace />
                }
              />

              <Route
                path="dashboard"
                element={<MemberDashboard />}
              />

              <Route
                path="place-order"
                element={<PlaceOrder />}
              />

              <Route
                path="my-order"
                element={<MyOrder />}
              />

              <Route
                path="orders"
                element={<MemberOrders />}
              />

              <Route
                path="invite-member"
                element={<InviteMember />}
              />

              <Route
                path="activity"
                element={<MemberActivity />}
              />

              <Route
                path="rewards"
                element={<Rewards />}
              />
            </Route>
          </Route>

          {/* INVALID URL */}
          <Route
            path="*"
            element={<HomeRedirect />}
          />

        </Routes>
        </MemberAccessGuard>
      </AuthProvider>
    </BrowserRouter>
  );
}