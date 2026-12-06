-- Đồng ý của người dùng (thời điểm + phiên bản chính sách) và nhật ký từng lần thử quét khuôn mặt.
-- Chạy TRƯỚC khi deploy backend có ConsentService / giới hạn lần thử khuôn mặt (production dùng DB_SYNCHRONIZE=false).
BEGIN;

CREATE TABLE IF NOT EXISTS public.user_consents (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    kind character varying(20) NOT NULL,              -- terms | cccd_image | face
    policy_version character varying(20) NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    withdrawn_at timestamp with time zone,
    CONSTRAINT pk_user_consents PRIMARY KEY (id),
    CONSTRAINT fk_user_consents_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_consents_user_kind ON public.user_consents USING btree (user_id, kind);

CREATE TABLE IF NOT EXISTS public.face_attempts (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    outcome character varying(10) NOT NULL,           -- passed | failed | error
    reason character varying(300),
    match_score real,
    liveness_score real,
    CONSTRAINT pk_face_attempts PRIMARY KEY (id),
    CONSTRAINT fk_face_attempts_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_face_attempts_user_time ON public.face_attempts USING btree (user_id, created_at);

-- Tài khoản tạo trước khi có bảng này đã bấm đồng ý chính sách lúc đăng ký (ô bắt buộc trên form),
-- nhưng thời điểm và phiên bản không được lưu: ghi nhận theo ngày tạo tài khoản, phiên bản "truoc-2026-12-06".
INSERT INTO public.user_consents (user_id, kind, policy_version, granted_at)
SELECT u.id, 'terms', 'truoc-2026-12-06', u.created_at
FROM public.users u
WHERE NOT EXISTS (SELECT 1 FROM public.user_consents c WHERE c.user_id = u.id AND c.kind = 'terms');

COMMIT;
