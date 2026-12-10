import { Alert, App, Button, Descriptions, Drawer, Form, Input, InputNumber, Typography } from "antd";
import React from "react";

import {
  CameraCollection,
  CameraConflictError,
  deleteCamera,
  getEditor,
  ICameraValues,
  LOGIN_URL,
  parseCoordinatePair,
  saveCamera,
  UnauthenticatedError,
} from "@/libs/cameraEdit";

export const CAMERA_SIDEBAR_WIDTH = 380;

export interface ISelectedCamera {
  properties: Record<string, any>;
  coordinates: [number, number];
}

interface ICameraDetailProps {
  original: ICameraValues | null;
  onDirtyChange: (isDirty: boolean) => void;
  onBusyChange: (isBusy: boolean) => void;
  onReload: () => void;
  onSaved: (id: number, collection: CameraCollection) => void;
  onDeleted: (id: number, collection: CameraCollection) => void;
}

/** Hộp thoại phải nằm trong phần tử toàn màn hình thì mới nhìn thấy. */
export const getModalContainer = () => (document.fullscreenElement as HTMLElement | null) ?? document.body;

const READONLY_FIELDS = [
  ["type", "Loại"],
  ["direction", "Hướng"],
  ["group", "Nhóm vị trí"],
  ["ward", "Xã, phường"],
  ["adminLevel", "Loại ĐVHC"],
  ["sharedPole", "Mã cột dùng chung"],
  ["surveyType", "Loại theo khảo sát"],
  ["oldSystem", "HT. 33 camera cũ"],
  ["network", "Mạng"],
  ["power", "Điện/Tủ"],
  ["note", "Ghi chú"],
  ["description", "Mô tả chi tiết"],
];

function CameraDetail({
  camera,
  original,
  onDirtyChange,
  onBusyChange,
  onReload,
  onSaved,
  onDeleted,
}: ICameraDetailProps & { camera: ISelectedCamera }) {
  const { id, name, direction } = camera.properties;
  const [longitude, latitude] = camera.coordinates;
  const { modal, message } = App.useApp();
  const [form] = Form.useForm<ICameraValues>();
  const values = Form.useWatch([], form);
  const [editor, setEditor] = React.useState<string | null>();
  const [pendingAction, setPendingAction] = React.useState<"save" | "delete" | null>(null);
  const [error, setError] = React.useState<React.ReactNode>(null);

  React.useEffect(() => {
    getEditor()
      .then(setEditor)
      .catch((sessionError) => {
        console.error("Failed to check session", sessionError);
        setEditor(null);
      });
  }, []);

  const canEdit = Boolean(editor && original);

  // Dán "vĩ độ, kinh độ" vào một trong hai ô → điền cả hai.
  const handleCoordinatePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const pair = parseCoordinatePair(event.clipboardData.getData("text"));
    if (!pair) return;
    event.preventDefault();
    form.setFieldsValue(pair);
    form.validateFields(["latitude", "longitude"]).catch(() => undefined);
  };
  const isDirty = Boolean(
    original &&
      values &&
      values.name !== undefined &&
      (values.name.trim() !== original.name.trim() || values.longitude !== original.longitude || values.latitude !== original.latitude)
  );

  React.useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const run = async (action: "save" | "delete", operation: () => Promise<void>) => {
    setPendingAction(action);
    onBusyChange(true);
    setError(null);
    try {
      await operation();
    } catch (operationError) {
      console.error(`Failed to ${action} camera`, operationError);
      if (operationError instanceof CameraConflictError) {
        setError(
          <>
            Camera này vừa được người khác thay đổi. Hãy tải lại dữ liệu rồi thử lại.{" "}
            <Typography.Link
              onClick={() => {
                setError(null);
                onReload();
              }}
            >
              Tải lại
            </Typography.Link>
          </>
        );
      } else if (operationError instanceof UnauthenticatedError) {
        setError(
          <>
            Phiên đăng nhập đã hết hạn.{" "}
            <Typography.Link href={LOGIN_URL} target="_blank">Đăng nhập ở tab mới</Typography.Link>
          </>
        );
      } else {
        setError("Thao tác thất bại, vui lòng thử lại.");
      }
    } finally {
      setPendingAction(null);
      onBusyChange(false);
    }
  };

  const handleSave = (next: ICameraValues) => {
    if (!original || !canEdit || !isDirty) return;
    run("save", async () => {
      const collection = await saveCamera(id, original, next);
      onSaved(id, collection);
      message.success("Đã lưu camera");
    });
  };

  const handleDelete = () => {
    if (!original) return;
    modal.confirm({
      title: "Xoá camera này?",
      content: (
        <div className="flex flex-col gap-1">
          <span className="font-semibold">{name}</span>
          <span>ID: {id}</span>
          <span>Hướng: {direction || "-"}</span>
          <span className="mt-2">Camera sẽ bị xoá khỏi bản đồ của mọi người dùng.</span>
        </div>
      ),
      okText: "Xoá",
      okButtonProps: { danger: true },
      cancelText: "Huỷ",
      focusable: { autoFocusButton: "cancel" },
      getContainer: getModalContainer,
      onOk: () => {
        run("delete", async () => {
          const collection = await deleteCamera(id, original);
          onDeleted(id, collection);
          message.success("Đã xoá camera");
        });
      },
    });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4">
        <Form
          form={form}
          layout="vertical"
          initialValues={original ?? { name, longitude, latitude }}
          disabled={!canEdit || pendingAction !== null}
          onFinish={handleSave}
        >
          <Form.Item name="name" label="Tên" rules={[{ required: true, whitespace: true, message: "Nhập tên camera" }]}>
            <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} />
          </Form.Item>
          <div className="grid grid-cols-2 gap-3">
            <Form.Item
              name="latitude"
              label="Vĩ độ"
              className="mb-0!"
              rules={[{ required: true, type: "number", min: -90, max: 90, message: "Từ -90 đến 90" }]}
            >
              <InputNumber controls={false} className="w-full!" onPaste={handleCoordinatePaste} />
            </Form.Item>
            <Form.Item
              name="longitude"
              label="Kinh độ"
              className="mb-0!"
              rules={[{ required: true, type: "number", min: -180, max: 180, message: "Từ -180 đến 180" }]}
            >
              <InputNumber controls={false} className="w-full!" onPaste={handleCoordinatePaste} />
            </Form.Item>
          </div>
        </Form>

        {error && <Alert type="error" showIcon title={error} />}

        <Descriptions
          column={1}
          size="small"
          bordered
          items={READONLY_FIELDS.filter(([key]) => key in camera.properties).map(([key, label]) => ({
            key,
            label,
            children: <span className="whitespace-pre-wrap wrap-anywhere">{camera.properties[key] || "-"}</span>,
          }))}
        />

        <Typography.Link
          href={`https://www.google.com/maps?q=${latitude},${longitude}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Mở Google Maps
        </Typography.Link>
      </div>

      <div className="shrink-0 border-t border-slate-200 p-4 flex gap-2">
        {canEdit && (
          <>
            <Button danger loading={pendingAction === "delete"} disabled={pendingAction !== null} onClick={handleDelete}>
              Xoá
            </Button>
            <Button
              className="ml-auto!"
              disabled={!isDirty || pendingAction !== null}
              onClick={() => {
                form.resetFields();
                setError(null);
              }}
            >
              Huỷ
            </Button>
            <Button
              type="primary"
              loading={pendingAction === "save"}
              disabled={!isDirty || pendingAction !== null}
              onClick={form.submit}
            >
              Lưu
            </Button>
          </>
        )}
        {editor === null && <Button block type="primary" href={LOGIN_URL}>Đăng nhập để chỉnh sửa</Button>}
      </div>
    </div>
  );
}

/** Sidebar bên phải: thông tin camera, sửa tên và toạ độ, xoá. */
export function CameraDetailSidebar({
  camera,
  onClose,
  ...detailProps
}: ICameraDetailProps & { camera: ISelectedCamera | null; onClose: () => void }) {
  const lastCameraRef = React.useRef(camera);
  if (camera) lastCameraRef.current = camera;
  const shownCamera = camera ?? lastCameraRef.current;

  return (
    <Drawer
      title="Thông tin camera"
      placement="right"
      size={Math.min(CAMERA_SIDEBAR_WIDTH, window.innerWidth - 48)}
      open={Boolean(camera)}
      mask={false}
      getContainer={false}
      destroyOnHidden
      onClose={onClose}
      styles={{ body: { padding: 0 } }}
    >
      {shownCamera && (
        <CameraDetail
          key={JSON.stringify([shownCamera.properties.id, shownCamera.properties.name, shownCamera.coordinates])}
          camera={shownCamera}
          {...detailProps}
        />
      )}
    </Drawer>
  );
}
