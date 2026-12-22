import { ArrowLeftIcon } from "lucide-react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { SubagentApprovalDialog } from "#components/chat/subagent-approval-dialog";
import { Toaster } from "#components/ui/sonner";
import { useSubagentApproval } from "#hooks/use-subagent-approval";
import { hasMacOSOverlayTitlebar } from "#lib/platform";
import { cn } from "#lib/utils";
import { selectSelectedConversation, useChatStore } from "#store/chat";
import { AppSidebar } from "./app-sidebar";
import { ChatWidthProvider } from "./chat-width-provider";
import { ThemeProvider } from "./theme-provider";
import { SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from "./ui/sidebar";
import { TooltipProvider } from "./ui/tooltip";

/** Renders the shell top bar for non-chat routes and empty chat states. */
function ShellTopBar({ isChatRoute }: { isChatRoute: boolean }) {
  const { isMobile, state: sidebarState } = useSidebar();
  const overlayTitlebar = hasMacOSOverlayTitlebar();
  const needsTrafficLightInset = overlayTitlebar && (isMobile || sidebarState === "collapsed");

  return (
    <div
      data-tauri-drag-region={overlayTitlebar || undefined}
      className={cn(
        "flex h-10 items-center gap-2 border-b px-3 py-1.5",
        needsTrafficLightInset && (isMobile ? "pl-20" : "pl-10"),
      )}
    >
      <SidebarTrigger />
      {!isChatRoute && (
        <Link
          to="/"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon className="size-4" />
          Back to chat
        </Link>
      )}
    </div>
  );
}

/** Renders the application shell with sidebar, optional top bar, and routed content. */
export function Layout() {
  const location = useLocation();
  const isChatRoute = location.pathname === "/";
  // The chat page renders its own header (with the sidebar toggle) once a
  // conversation is selected, so this top bar is only needed elsewhere.
  const hasSelectedConversation = useChatStore(
    (state) => selectSelectedConversation(state) != null,
  );
  const showTopBar = !isChatRoute || !hasSelectedConversation;
  // Mounted app-wide, not inside ChatArea: a pending subagent request must stay
  // visible if the user switches conversations or opens Settings while the
  // parent turn is still running.
  const subagentApproval = useSubagentApproval();

  return (
    <ThemeProvider>
      <ChatWidthProvider>
        <div className="flex h-full overflow-hidden">
          <TooltipProvider delayDuration={300}>
            <SidebarProvider>
              <AppSidebar />
              <SidebarInset className="min-h-0">
                {showTopBar && <ShellTopBar isChatRoute={isChatRoute} />}
                <Outlet />
              </SidebarInset>
            </SidebarProvider>
          </TooltipProvider>
        </div>
        <SubagentApprovalDialog
          request={subagentApproval.request}
          onApprove={subagentApproval.approve}
          onDeny={subagentApproval.deny}
        />
        <Toaster />
      </ChatWidthProvider>
    </ThemeProvider>
  );
}
