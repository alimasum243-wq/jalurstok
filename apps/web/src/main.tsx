import React, { Component, type ErrorInfo, type ReactNode } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ToastProvider } from "./components/ToastProvider";
import "./index.css";

type AppErrorBoundaryState = { hasError: boolean; errorCode: string };

function getSafeErrorCode(error: Error): string {
  const message = error.message.toLowerCase();
  if (message.includes("failed to fetch dynamically imported module") || message.includes("loading chunk") || message.includes("module script")) {
    return "APP-ASSET-LOAD";
  }
  return "APP-RENDER-ERROR";
}

class AppErrorBoundary extends Component<{children:ReactNode},AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false, errorCode: "APP-UNKNOWN" };
  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { hasError: true, errorCode: getSafeErrorCode(error) };
  }
  componentDidCatch(error:Error,info:ErrorInfo){
    console.error("JalurStok gagal ditampilkan:",error,info.componentStack);
  }
  render(){
    if(this.state.hasError)return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><section role="alert" className="w-full max-w-md space-y-3 rounded-2xl border border-red-200 bg-white p-6 shadow-sm"><h1 className="text-lg font-bold text-slate-900">Halaman JalurStok mengalami kendala</h1><p className="text-sm leading-6 text-slate-600">Aplikasi gagal menampilkan halaman ini. Muat ulang halaman untuk mencoba kembali.</p><p className="text-xs font-semibold tracking-wide text-rose-700">Kode kendala: {this.state.errorCode}</p><button type="button" onClick={()=>window.location.reload()} className="min-h-11 w-full rounded-xl bg-[#102b5c] px-4 text-sm font-semibold text-white">Muat Ulang Halaman</button></section></main>;
    return this.props.children;
  }
}

if ("serviceWorker" in navigator) {
  void navigator.serviceWorker.getRegistrations().then((registrations) => Promise.all(registrations.map((registration) => registration.unregister()))).catch((error) => console.warn("Gagal menonaktifkan service worker lama:", error));
}

const root=document.getElementById("root");
if(!root)throw new Error("Elemen root JalurStok tidak ditemukan.");
ReactDOM.createRoot(root).render(<React.StrictMode><ToastProvider><AppErrorBoundary><App/></AppErrorBoundary></ToastProvider></React.StrictMode>);
