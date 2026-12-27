"use client";

import Link from "next/link";
import { manualGroups } from "../lib/manualNav";

export default function Sidebar() {
  return (
    <aside className="hidden lg:block w-64 shrink-0">
      <nav className="sticky top-24" aria-label="Manual contents">
        {manualGroups.map((group) => (
          <div key={group.title} className="mb-8">
            <p className="text-xs uppercase tracking-wider text-gray-500 mb-3">
              {group.title}
            </p>

            <div className="flex flex-col gap-1">
              {group.items.map((item) => (
                <Link
                  key={item.label}
                  href={item.href}
                  className="text-sm text-gray-400 hover:text-white hover:bg-white/5 rounded-lg px-2 py-1.5 transition"
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </nav>
    </aside>
  );
}
