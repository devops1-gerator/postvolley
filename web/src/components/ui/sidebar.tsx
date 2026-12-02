import * as React from "react"
import { PanelLeft } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"

type SidebarContextValue = { open: boolean; toggle: () => void }
const SidebarContext = React.createContext<SidebarContextValue | null>(null)
function useSidebar() {
  const value = React.useContext(SidebarContext)
  if (!value) throw new Error("Sidebar components must be inside SidebarProvider")
  return value
}

export function SidebarProvider({ children, defaultOpen = false, className }: React.PropsWithChildren<{ defaultOpen?: boolean; className?: string }>) {
  const [open, setOpen] = React.useState(defaultOpen)
  const toggle = React.useCallback(() => setOpen((value) => !value), [])
  return <SidebarContext.Provider value={{ open, toggle }}><TooltipProvider><div data-slot="sidebar-wrapper" className={cn("flex min-h-screen w-full bg-sidebar text-sidebar-foreground", className)}>{children}</div></TooltipProvider></SidebarContext.Provider>
}

export function Sidebar({ children, collapsible = "icon", className }: React.PropsWithChildren<{ collapsible?: "icon"; className?: string }>) {
  const { open, toggle } = useSidebar()
  return <>
    <button type="button" aria-label="Close navigation" onClick={toggle} className={cn("fixed inset-0 z-30 bg-foreground/20 md:hidden", !open && "hidden")} />
    <aside data-slot="sidebar" data-state={open ? "expanded" : "collapsed"} className={cn("group/sidebar fixed inset-y-0 left-0 z-40 flex h-screen shrink-0 flex-col bg-sidebar transition-[width,transform] duration-200 md:sticky md:z-auto md:translate-x-0", open ? "w-60 translate-x-0" : "w-16 -translate-x-full md:translate-x-0", className)}>{children}</aside>
  </>
}

export function SidebarInset({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  return <div data-slot="sidebar-inset" className={cn("m-0 flex min-w-0 flex-1 flex-col overflow-hidden bg-background md:m-2 md:rounded-2xl md:border md:border-border", className)}>{children}</div>
}

export function SidebarTrigger({ className }: { className?: string }) {
  const { toggle } = useSidebar()
  return <Button type="button" variant="ghost" size="icon" className={cn("size-9", className)} onClick={toggle} aria-label="Toggle sidebar"><PanelLeft /></Button>
}

export function SidebarMenu({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  return <ul data-slot="sidebar-menu" className={cn("flex flex-col gap-1", className)}>{children}</ul>
}

export function SidebarMenuItem({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  return <li data-slot="sidebar-menu-item" className={cn("group/menu-item relative", className)}>{children}</li>
}

export function SidebarHeader({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  return <div data-slot="sidebar-header" className={cn("flex h-14 shrink-0 items-center gap-2 px-3", className)}>{children}</div>
}

export function SidebarContent({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  return <div data-slot="sidebar-content" className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto px-2", className)}>{children}</div>
}

export function SidebarFooter({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  return <div data-slot="sidebar-footer" className={cn("mt-auto flex shrink-0 flex-col gap-2 p-2", className)}>{children}</div>
}

export function SidebarGroupLabel({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  const { open } = useSidebar()
  return <div data-slot="sidebar-group-label" className={cn("px-3 pb-1 pt-4 text-[11px] font-medium uppercase tracking-wide text-muted-foreground", !open && "sr-only", className)}>{children}</div>
}

export function SidebarMenuButton({ children, tooltip, isActive, className, onClick }: React.PropsWithChildren<{ tooltip?: string; isActive?: boolean; className?: string; onClick?: () => void }>) {
  const { open, toggle } = useSidebar()
  const button = <button type="button" onClick={() => { onClick?.(); if (window.matchMedia("(max-width: 767px)").matches && open) toggle() }} aria-current={isActive ? "page" : undefined} className={cn("flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-primary", isActive && "bg-sidebar-accent font-medium text-sidebar-primary", !open && "justify-center px-0", className)}>{children}</button>
  if (open || !tooltip) return button
  return <Tooltip><TooltipTrigger asChild>{button}</TooltipTrigger><TooltipContent side="right">{tooltip}</TooltipContent></Tooltip>
}
