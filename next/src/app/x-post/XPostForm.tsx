"use client";

import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Link as MuiLink,
  TextField,
  Typography,
} from "@mui/material";
import SendIcon from "@mui/icons-material/Send";
import MultiImageUpload from "@/components/MultiImageUpload";
import { X_POST_MAX_IMAGES } from "@/lib/x-constants";
import { X_HANDLE, X_PROFILE_URL } from "@/lib/site-config";
import { useXPostForm } from "./useXPostForm";

export default function XPostForm() {
  const form = useXPostForm();

  return (
    <Box sx={{ maxWidth: 680, mx: "auto" }}>
      <Alert severity="info" sx={{ mb: 3 }}>
        投稿先は{" "}
        <MuiLink href={X_PROFILE_URL} target="_blank" rel="noopener noreferrer">
          {X_HANDLE}
        </MuiLink>{" "}
        です。送信すると即座に公開され、取り消しは X 側でしか行えません。
      </Alert>

      {form.posted && (
        <Alert severity="success" sx={{ mb: 3 }} onClose={form.clearPosted}>
          投稿しました。
          {form.posted.url && (
            <>
              {" "}
              <MuiLink href={form.posted.url} target="_blank" rel="noopener noreferrer">
                投稿を開く
              </MuiLink>
            </>
          )}
        </Alert>
      )}

      {form.error && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={form.clearError}>
          {form.error}
        </Alert>
      )}

      <Card variant="outlined">
        <CardContent>
          <TextField
            label="本文"
            value={form.text}
            onChange={(e) => form.setText(e.target.value)}
            multiline
            minRows={5}
            fullWidth
            error={form.tooLong}
            disabled={form.posting}
            placeholder="制作の様子、新作の告知など"
          />

          <Box
            sx={{
              display: "flex",
              justifyContent: "flex-end",
              mt: 1,
              color: form.tooLong ? "error.main" : "text.secondary",
            }}
          >
            <Typography variant="caption">
              残り {form.remaining} 文字
            </Typography>
          </Box>

          {form.containsUrl && (
            // 本文にURLを入れると1件 $0.20、入れなければ $0.015。
            // X 側もリンク付き投稿のリーチを絞る傾向があるため、リプライへの分離を促す。
            <Alert severity="warning" sx={{ mt: 1 }}>
              本文にURLが含まれています。URL入りの投稿は課金が約13倍（$0.015 →
              $0.20）になり、表示も伸びにくい傾向があります。リンクは投稿後のリプライに置くことを推奨します。
            </Alert>
          )}

          <Box sx={{ mt: 3 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              画像（最大 {X_POST_MAX_IMAGES} 枚）
            </Typography>
            <MultiImageUpload
              key={form.uploaderKey}
              value={form.images}
              onChange={form.setImages}
              maxImages={X_POST_MAX_IMAGES}
              disabled={form.posting}
              onUploadStateChange={form.onUploadStateChange}
            />
          </Box>

          <Box sx={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 2, mt: 3 }}>
            {form.uploading && (
              <Typography variant="caption" color="text.secondary">
                画像のアップロードが終わるまで投稿できません
              </Typography>
            )}
            <Button
              variant="contained"
              startIcon={
                form.posting ? <CircularProgress size={18} color="inherit" /> : <SendIcon />
              }
              onClick={form.requestPost}
              disabled={!form.canPost}
            >
              {form.posting ? "送信中..." : "X に投稿"}
            </Button>
          </Box>
        </CardContent>
      </Card>

      <Dialog open={form.confirmOpen} onClose={form.cancelConfirm}>
        <DialogTitle>添付する画像を確認してください</DialogTitle>
        <DialogContent>
          <DialogContentText>
            一部の画像をアップロードできませんでした（{form.uploadError}）。
            {form.images.length > 0
              ? `このまま投稿すると、画面に表示されている ${form.images.length} 枚だけが添付されます。`
              : "このまま投稿すると、画像なしで本文だけが投稿されます。"}
            投稿は即座に公開され、取り消しは X 側でしか行えません。
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={form.cancelConfirm}>戻って画像を確認する</Button>
          <Button variant="contained" onClick={form.confirmPost} disabled={!form.canPost}>
            この内容で投稿
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
