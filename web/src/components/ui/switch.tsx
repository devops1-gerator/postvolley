import * as React from "react"
import { cn } from "@/lib/utils"

type SwitchProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> & {
  checked?: boolean
  defaultChecked?: boolean
  onCheckedChange?: (checked: boolean) => void
}

export function Switch({ checked, defaultChecked = false, onCheckedChange, disabled, className, ...props }: SwitchProps) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultChecked)
  const isChecked = checked ?? uncontrolled
  return <button type="button" role="switch" aria-checked={isChecked} data-state={isChecked ? "checked" : "unchecked"} disabled={disabled} onClick={() => { const next = !isChecked; if (checked === undefined) setUncontrolled(next); onCheckedChange?.(next); }} className={cn("peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-input transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input", className)} {...props}><span className={cn("pointer-events-none block size-4 rounded-full bg-background shadow-sm ring-0 transition-transform", isChecked ? "translate-x-4" : "translate-x-0")} /></button>
}
