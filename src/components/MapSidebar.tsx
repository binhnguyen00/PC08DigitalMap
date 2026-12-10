import { Button, Checkbox, Drawer, Empty, Grid, Segmented, Splitter, Typography } from "antd";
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
  extra,
  description,
  children,
}: React.PropsWithChildren<{ icon: AnimatedIcon; title: string; extra?: React.ReactNode; description?: React.ReactNode }>) => {
  const { ref, triggerProps } = useIconHover();

  return (
    <section className="flex flex-col gap-2.5" {...triggerProps}>
      <div className="flex items-center justify-between gap-2">
        <Typography.Title level={5} className="m-0! flex items-center gap-2 text-sm!">
          <Icon ref={ref} size={16} />
          {title}
        </Typography.Title>
        {extra}
      </div>
      {description && <Typography.Text type="secondary" className="-mt-1 text-xs">{description}</Typography.Text>}
      {children}
    </section>
  );
};

/** Một dòng bật/tắt lớp: ô chọn, ký hiệu, tên và số lượng căn phải. */
export const LayerToggle = ({
  checked,
  onChange,
  count,
  disabled,
  ...labelProps
}: LayerLabelProps & {
  checked: boolean;
  onChange: (checked: boolean) => void;
  count?: React.ReactNode;
  disabled?: boolean;
}) => (
  <Checkbox
    checked={checked}
    disabled={disabled}
    onChange={(event) => onChange(event.target.checked)}
    className={cn(
      "-mx-2 w-[calc(100%+1rem)] rounded-md px-2 py-1 transition-colors hover:bg-slate-100 [&_.ant-checkbox-label]:flex [&_.ant-checkbox-label]:flex-1 [&_.ant-checkbox-label]:min-w-0 [&_.ant-checkbox-label]:items-center [&_.ant-checkbox-label]:justify-between [&_.ant-checkbox-label]:gap-2",
      !checked && "[&_.ant-checkbox-label]:text-slate-400"
    )}
  >
    <LayerLabel {...labelProps} />
    {count !== undefined && <span className="shrink-0 text-xs tabular-nums text-slate-500">{count}</span>}
  </Checkbox>
);

export const SidebarCount = ({ children }: React.PropsWithChildren) => (
  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-600">{children}</span>
);

type LayerLabelProps = {
  /** Bỏ trống = không vẽ ký hiệu màu. */
  color?: string;
  label: React.ReactNode;
  shape?: "dot" | "square" | "line" | "outline";
};

export const LayerLabel = ({ color, label, shape = "dot" }: LayerLabelProps) => (
  <span className="inline-flex min-w-0 items-center gap-2">
    {color && <span
      className={cn(
        "inline-block shrink-0",
        shape === "dot" && "h-3 w-3 rounded-full",
        shape === "square" && "h-3 w-3 rounded-sm",
        shape === "line" && "h-1 w-4 rounded-full",
        shape === "outline" && "h-3 w-3 rounded-sm border-2 border-dashed"
      )}
      style={shape === "outline" ? { borderColor: color } : { backgroundColor: color }}
    />}
    <span className="truncate">{label}</span>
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
  scroll = true,
}: {
  items: SidebarSearchItem[];
  onSelect: (key: string) => void;
  /** Tự cuộn trong khung cao tối đa; tắt khi danh sách đã nằm trong vùng cuộn của sidebar. */
  scroll?: boolean;
}) => {
  if (!items.length) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy kết quả" />;
  }

  return (
    <div className={cn("-mx-2", scroll && "max-h-80 overflow-y-auto")}>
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
  header,
  footer,
  children,
}: React.PropsWithChildren<{ sidebar: React.ReactNode; header?: React.ReactNode; footer?: React.ReactNode }>) => {
  const screens = Grid.useBreakpoint();
  const isCompact = screens.lg === false;
  const [isDrawerOpen, setIsDrawerOpen] = React.useState(false);
  const sidebarWidth = useMapSidebarStore((state) => state.width);

  const sidebarContent = <div className="flex flex-col gap-4 p-4">{sidebar}</div>;
  const sidebarHeader = header && <div className="shrink-0 border-b border-slate-200 p-4">{header}</div>;

  if (!isCompact) {
    return (
      <Splitter
        className="w-full h-[calc(100vh-64px)]"
        onResizeEnd={(sizes) => useMapSidebarStore.setState({ width: sizes[0] })}
      >
        <Splitter.Panel defaultSize={sidebarWidth} min={240} max={600} className="flex flex-col overflow-hidden! bg-white">
          {sidebarHeader}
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
        {sidebarHeader}
        {sidebarContent}
      </Drawer>
    </div>
  );
};
