-- Đổi email/số điện thoại được xác nhận qua link gửi trong email (chạy TRƯỚC khi deploy; production dùng DB_SYNCHRONIZE=false).
BEGIN;

CREATE TABLE IF NOT EXISTS public.contact_changes (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    new_email character varying(255),
    change_phone boolean DEFAULT false NOT NULL,
    new_phone character varying(20),
    token_hash character varying(64) NOT NULL,
    sent_to character varying(255) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    confirmed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    ip character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pk_contact_changes PRIMARY KEY (id),
    CONSTRAINT uq_contact_changes_token_hash UNIQUE (token_hash),
    CONSTRAINT fk_contact_changes_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_contact_changes_user ON public.contact_changes USING btree (user_id, created_at);

COMMIT;
