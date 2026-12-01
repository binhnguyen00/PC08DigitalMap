import { Button, Drawer, Empty, Grid, Segmented, Splitter, Typography } from "antd";
import { useIconHover, type IconHandle } from "@animateicons/react";
import { GlobeIcon, LayersIcon } from "@animateicons/react/lucide";
import React from "react";

import { cn } from "@/libs/tailwind";
import { useMapSidebarStore, type Basemap } from "@/stores/mapSidebar";

export type AnimatedIcon = React.ForwardRefExoticComponent<{ size?: number } & React.RefAttributes<IconHandle>>;

/** Icon tiêu đề chuyển động khi rê chuột vào bất kỳ đâu trong mục */
export const SidebarSection = ({
  icon: Icon,
  title,
  children,
}: React.PropsWithChildren<{ icon: AnimatedIcon; title: string }>) => {
  const { ref, triggerProps } = useIconHover();

  return (
    <section className="flex flex-col gap-3" {...triggerProps}>
      <Typography.Title level={5} className="m-0! flex items-center gap-2">
        <Icon ref={ref} size={18} />
        {title}
      </Typography.Title>
      {children}
    </section>
  );
};

type LayerLabelProps = {
  color: string;
  label: React.ReactNode;
  shape?: "dot" | "square" | "line" | "outline";
};

export const LayerLabel = ({ color, label, shape = "dot" }: LayerLabelProps) => (
  <span className="inline-flex items-center gap-2">
    <span
      className={cn(
        "inline-block shrink-0",
        shape === "dot" && "h-3 w-3 rounded-full",
        shape === "square" && "h-3 w-3 rounded-sm",
        shape === "line" && "h-1 w-4 rounded-full",
        shape === "outline" && "h-3 w-3 rounded-sm border-2 border-dashed"
      )}
      style={shape === "outline" ? { borderColor: color } : { backgroundColor: color }}
    />
    {label}
  </span>
);

export type SidebarSearchItem = {
  key: string;
  title: string;
  subtitle?: string;
  color?: string;
};

export const SidebarSearchResults = ({
  items,
  onSelect,
}: {
  items: SidebarSearchItem[];
  onSelect: (key: string) => void;
}) => {
  if (!items.length) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy kết quả" />;
  }

  return (
    <div className="max-h-80 overflow-y-auto">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className="block w-full cursor-pointer rounded-md border-0 bg-transparent px-2 py-1.5 text-left hover:bg-black/5"
          onClick={() => onSelect(item.key)}
        >
          <Typography.Text className="block">{item.title}</Typography.Text>
          {item.subtitle && (
            <Typography.Text type="secondary" className="flex items-center gap-1.5 text-xs">
              {item.color && <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />}
              {item.subtitle}
            </Typography.Text>
          )}
        </button>
      ))}
    </div>
  );
};

export const BasemapSection = () => {
  const basemap = useMapSidebarStore((state) => state.basemap);

  return (
    <SidebarSection icon={GlobeIcon} title="Bản đồ nền">
      <Segmented<Basemap>
        block
        value={basemap}
        onChange={(value) => useMapSidebarStore.setState({ basemap: value })}
        options={[
          { value: "default", label: "Mặc định" },
          { value: "satellite", label: "Vệ tinh" },
        ]}
      />
    </SidebarSection>
  );
};

/** Sidebar bên trái kéo giãn được trên màn hình lớn, chuyển thành Drawer trên màn hình nhỏ. */
export const MapSidebarLayout = ({
  sidebar,
  footer,
  children,
}: React.PropsWithChildren<{ sidebar: React.ReactNode; footer?: React.ReactNode }>) => {
  const screens = Grid.useBreakpoint();
  const isCompact = screens.lg === false;
  const [isDrawerOpen, setIsDrawerOpen] = React.useState(false);
  const sidebarWidth = useMapSidebarStore((state) => state.width);

  const sidebarContent = <div className="flex flex-col gap-4 p-4">{sidebar}</div>;

  if (!isCompact) {
    return (
      <Splitter
        className="w-full h-[calc(100vh-64px)]"
        onResizeEnd={(sizes) => useMapSidebarStore.setState({ width: sizes[0] })}
      >
        <Splitter.Panel defaultSize={sidebarWidth} min={240} max={600} className="flex flex-col overflow-hidden! bg-white">
          <div className="flex-1 min-h-0 overflow-y-auto">{sidebarContent}</div>
          {footer && <div className="shrink-0 border-t border-slate-200 p-4">{footer}</div>}
        </Splitter.Panel>

        <Splitter.Panel className="relative overflow-hidden">{children}</Splitter.Panel>
      </Splitter>
    );
  }

  return (
    <div className="relative w-full h-[calc(100vh-64px)] overflow-hidden">
      {children}

      <Button className="absolute! top-3 left-3 z-20 shadow-md" icon={<LayersIcon size={16} />} onClick={() => setIsDrawerOpen(true)}>
        Lớp bản đồ
      </Button>

      <Drawer
        title="Lớp bản đồ"
        placement="left"
        size={Math.min(320, window.innerWidth - 48)}
        open={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        getContainer={false}
        styles={{ body: { padding: 0 } }}
        footer={footer}
      >
        {sidebarContent}
      </Drawer>
    </div>
  );
};
