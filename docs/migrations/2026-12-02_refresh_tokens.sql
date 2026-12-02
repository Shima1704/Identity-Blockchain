-- Refresh-token sessions (short-lived access tokens + HttpOnly refresh cookie).
-- Apply BEFORE deploying the backend version that uses SessionService (DB_SYNCHRONIZE=false in production).
BEGIN;

CREATE TABLE IF NOT EXISTS public.refresh_tokens (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    subject_type character varying(10) NOT NULL,
    subject_id character varying(64) NOT NULL,
    family_id uuid NOT NULL,
    token_hash character varying(64) NOT NULL,
    fingerprint character varying(64),
    expires_at timestamp with time zone NOT NULL,
    family_expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    ip character varying(64),
    user_agent character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pk_refresh_tokens PRIMARY KEY (id),
    CONSTRAINT uq_refresh_tokens_token_hash UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_subject ON public.refresh_tokens USING btree (subject_type, subject_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON public.refresh_tokens USING btree (family_id);

COMMIT;
