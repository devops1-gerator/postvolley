import * as React from "react"
import { cn } from "@/lib/utils"

type ProgressProps = React.HTMLAttributes<HTMLDivElement> & { value?: number | null; indicatorClassName?: string }

export function Progress({ value = 0, className, indicatorClassName, ...props }: ProgressProps) {
  const percentage = Math.max(0, Math.min(100, value ?? 0))
  return <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage} data-slot="progress" className={cn("relative h-2 w-full overflow-hidden rounded-full bg-primary/20", className)} {...props}><div data-slot="progress-indicator" className={cn("h-full w-full flex-1 bg-primary transition-all", indicatorClassName)} style={{ transform: `translateX(-${100 - percentage}%)` }} /></div>
}
