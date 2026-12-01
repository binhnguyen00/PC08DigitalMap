import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Basemap = "default" | "satellite";

type MapSidebarState = {
  width: number;
  basemap: Basemap;
  showCityBoundary: boolean;
};

export const useMapSidebarStore = create<MapSidebarState>()(
  persist(
    (): MapSidebarState => ({
      width: 300,
      basemap: "default",
      showCityBoundary: true,
    }),
    { name: "pc08MapSidebar" },
  ),
);
