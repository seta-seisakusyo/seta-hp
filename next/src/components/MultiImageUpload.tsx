"use client";

import { useEffect } from "react";
import {
  Box,
  Button,
  CircularProgress,
  IconButton,
  Typography,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import AddPhotoAlternateIcon from "@mui/icons-material/AddPhotoAlternate";
import { IMAGE_ACCEPT, IMAGE_UPLOAD_HINT, PRODUCT_MAX_IMAGES } from "@/lib/image-upload-constants";
import { useImageUpload } from "@/lib/hooks/useImageUpload";

// 既定は商品画像の上限（API の検証と同じ値）。
const DEFAULT_MAX_IMAGES = PRODUCT_MAX_IMAGES;

interface MultiImageUploadProps {
  value: string[];
  onChange: (urls: string[]) => void;
  /** 添付上限。X投稿など媒体側の制限が異なる画面から上書きする。 */
  maxImages?: number;
  /** 追加・削除・並べ替えを止める（親の送信中など）。 */
  disabled?: boolean;
  /** アップロード中か・直近のアップロードの失敗を親へ伝える（送信を待たせる画面で使う）。 */
  onUploadStateChange?: (state: { uploading: boolean; error: string | null }) => void;
}

export default function MultiImageUpload({
  value,
  onChange,
  maxImages = DEFAULT_MAX_IMAGES,
  disabled = false,
  onUploadStateChange,
}: MultiImageUploadProps) {
  const { error, uploading, fileInputRef, handleFileSelect, openFileDialog } = useImageUpload({
    currentCount: value.length,
    maxFiles: maxImages,
    onUploaded: (urls) => onChange([...value, ...urls]),
  });

  useEffect(() => {
    onUploadStateChange?.({ uploading, error });
  }, [uploading, error, onUploadStateChange]);

  // アップロード中も並べ替え・削除を止める。完了時に足す先は最新の値だが、
  // 操作を受け付けると「消したはずの画像と新しい画像が同時に増える」ように見えるため。
  const locked = disabled || uploading;

  const handleRemove = (index: number) => {
    if (locked) return;
    const newImages = [...value];
    newImages.splice(index, 1);
    onChange(newImages);
  };

  const handleMoveUp = (index: number) => {
    if (locked || index === 0) return;
    const newImages = [...value];
    [newImages[index - 1], newImages[index]] = [newImages[index], newImages[index - 1]];
    onChange(newImages);
  };

  return (
    <Box>
      <input
        ref={fileInputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        onChange={handleFileSelect}
        style={{ display: "none" }}
        disabled={locked}
      />

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2 }}>
        {value.map((url, index) => (
          <Box
            key={url}
            sx={{
              position: "relative",
              width: 120,
              height: 120,
              borderRadius: 1,
              overflow: "hidden",
              border: index === 0 ? "2px solid" : "1px solid",
              borderColor: index === 0 ? "primary.main" : "grey.300",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={`画像 ${index + 1}`}
              style={{ width: "100%", height: "100%", objectFit: "cover", cursor: locked ? "default" : "pointer" }}
              onClick={() => handleMoveUp(index)}
            />
            {index === 0 && (
              <Box
                sx={{
                  position: "absolute",
                  bottom: 0,
                  left: 0,
                  right: 0,
                  bgcolor: "primary.main",
                  color: "white",
                  fontSize: "10px",
                  textAlign: "center",
                  py: 0.25,
                }}
              >
                メイン
              </Box>
            )}
            <IconButton
              size="small"
              sx={{
                position: "absolute",
                top: 2,
                right: 2,
                bgcolor: "rgba(255,255,255,0.9)",
                p: 0.5,
                "&:hover": { bgcolor: "rgba(255,255,255,1)" },
              }}
              onClick={() => handleRemove(index)}
              disabled={locked}
              aria-label={`画像 ${index + 1} を削除`}
            >
              <DeleteIcon fontSize="small" color="error" />
            </IconButton>
          </Box>
        ))}

        {value.length < maxImages && (
          <Button
            variant="outlined"
            onClick={openFileDialog}
            disabled={locked}
            sx={{
              width: 120,
              height: 120,
              display: "flex",
              flexDirection: "column",
              gap: 0.5,
              borderStyle: "dashed",
            }}
          >
            {uploading ? (
              <CircularProgress size={24} />
            ) : (
              <>
                <AddPhotoAlternateIcon />
                <Typography variant="caption">追加</Typography>
              </>
            )}
          </Button>
        )}
      </Box>

      {error && (
        <Typography variant="caption" color="error" sx={{ display: "block", mt: 1 }}>
          {error}
        </Typography>
      )}

      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
        {IMAGE_UPLOAD_HINT} - {value.length}/{maxImages}枚
        {value.length > 1 && " - クリックで順番変更"}
      </Typography>
    </Box>
  );
}
