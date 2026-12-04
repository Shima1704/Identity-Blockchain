-- Deleted accounts that may not register again (hashes of email, phone, CCCD).
-- Apply BEFORE deploying the backend that uses BlocklistService (DB_SYNCHRONIZE=false in production).
BEGIN;

CREATE TABLE IF NOT EXISTS public.blocked_identities (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    email_hash character varying(64),
    phone_hash character varying(64),
    cccd_hash character varying(64),
    label character varying(150) NOT NULL,
    reason character varying(300) NOT NULL,
    created_by character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    lifted_at timestamp with time zone,
    lifted_by character varying(50),
    CONSTRAINT pk_blocked_identities PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_blocked_email ON public.blocked_identities USING btree (email_hash);
CREATE INDEX IF NOT EXISTS idx_blocked_phone ON public.blocked_identities USING btree (phone_hash);
CREATE INDEX IF NOT EXISTS idx_blocked_cccd ON public.blocked_identities USING btree (cccd_hash);

COMMIT;
