import { useState } from "react";
import type { Preview } from "@/types";

// Mimics a Telegram channel message. The HTML comes from the server's renderer (same code that sends),
// which has already escaped values and stripped everything except Telegram's allowed tags.
export function TelegramPreview({ data }: { data: Preview | null }) {
  const [imgOk, setImgOk] = useState(true);
  return (
    <div className="flex min-h-64 items-start justify-center rounded-xl bg-[#0e1621] p-5">
      {!data ? (
        <div className="self-center text-sm text-[#7d8e9e]">Pick a listing to preview</div>
      ) : (
        <div className="w-full max-w-[340px] overflow-hidden rounded-xl bg-[#182533] text-[14px] leading-[1.4] text-[#f5f5f5] shadow-md">
          {data.imageUrl && imgOk && (
            <img src={data.imageUrl} alt="" onError={() => setImgOk(false)} className="max-h-[300px] w-full bg-[#22303f] object-cover" />
          )}
          <div
            className="px-3 pb-2 pt-2 break-words whitespace-pre-wrap [&_a]:text-[#6ab3f3]"
            dangerouslySetInnerHTML={{ __html: data.html }}
          />
          {data.buttons.map((b) => (
            <a key={b.url} href={b.url} target="_blank" rel="noreferrer"
               className="mx-1.5 mb-1.5 block rounded-lg bg-[#2b3d52] p-2 text-center font-medium text-[#6ab3f3] no-underline hover:bg-[#33485f]">
              {b.text}
            </a>
          ))}
          <div className="px-2.5 pb-1.5 text-right text-[11px] text-[#7d8e9e]">
            {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </div>
        </div>
      )}
    </div>
  );
}
