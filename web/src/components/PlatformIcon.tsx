import { cn } from "@/lib/utils";
import type { Platform } from "@/types";

// Small lettered badges in each network's colour. Plain shapes on purpose: no logos or trademarked artwork.
const STYLE: Record<Platform, { bg: string; text: string }> = {
  telegram: { bg: "bg-[#229ED9]", text: "T" },
  facebook: { bg: "bg-[#1877F2]", text: "f" },
  instagram: { bg: "bg-gradient-to-br from-[#833AB4] via-[#E1306C] to-[#F77737]", text: "ig" },
  linkedin: { bg: "bg-[#0A66C2]", text: "in" },
  whatsapp_channel: { bg: "bg-[#25D366]", text: "wa" },
  vk: { bg: "bg-[#0077FF]", text: "vk" },
  x: { bg: "bg-[#14171A] ring-1 ring-white/25", text: "X" },
};

export function PlatformIcon({ platform, className }: { platform: Platform; className?: string }) {
  const s = STYLE[platform] ?? STYLE.telegram;
  return (
    <span aria-label={platform} className={cn("inline-grid size-5 shrink-0 place-items-center rounded-[5px] text-[10px] font-bold leading-none text-white", s.bg, className)}>
      {s.text}
    </span>
  );
}
