import { useState } from "react";
import AdminConsole from "./components/AdminConsole";
import AdminLogin from "./components/AdminLogin";
import LandingPage from "./components/LandingPage";
import SetterAuth from "./components/SetterAuth";
import SetterPortal from "./components/SetterPortal";
import type { AdminId } from "./types";

type Screen = "landing" | "setter-auth" | "setter-portal" | "admin-login" | "admin-console";

export default function App() {
  const [screen, setScreen] = useState<Screen>("landing");
  const [setterToken, setSetterToken] = useState("");
  const [setterId, setSetterId] = useState("");
  const [adminToken, setAdminToken] = useState("");
  const [adminId, setAdminId] = useState<AdminId>("ADMIN_01");

  function signOutSetter() {
    setSetterToken("");
    setSetterId("");
    setScreen("setter-auth");
  }

  function signOutAdmin() {
    setAdminToken("");
    setScreen("landing");
  }

  return (
    <>
      {screen === "landing" && (
        <LandingPage
          onSetter={() => setScreen("setter-auth")}
          onAdmin={() => setScreen("admin-login")}
        />
      )}
      {screen === "setter-auth" && (
        <SetterAuth
          onBack={() => setScreen("landing")}
          onLogin={(token, id) => {
            setSetterToken(token);
            setSetterId(id);
            setScreen("setter-portal");
          }}
        />
      )}
      {screen === "setter-portal" && setterToken && (
        <SetterPortal token={setterToken} setterId={setterId} onLogout={signOutSetter} />
      )}
      {screen === "admin-login" && (
        <AdminLogin
          onBack={() => setScreen("landing")}
          onLogin={(token, id) => {
            setAdminToken(token);
            setAdminId(id);
            setScreen("admin-console");
          }}
        />
      )}
      {screen === "admin-console" && adminToken && (
        <AdminConsole
          token={adminToken}
          adminId={adminId}
          onSwitch={(token, id) => {
            setAdminToken(token);
            setAdminId(id);
          }}
          onLogout={signOutAdmin}
        />
      )}
    </>
  );
}
