-- Toàn bộ schema VNChain (các entity hiện tại) cho một database TRỐNG, ví dụ một project Neon / Supabase mới.
-- Chạy một lần, trước lần khởi động đầu tiên của backend (production giữ DB_SYNCHRONIZE=false).
-- KHÔNG chạy các migration có ngày sau đó: chúng chỉ nâng cấp database được tạo trước chúng.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

CREATE TYPE public.users_role_enum AS ENUM (
    'user',
    'admin',
    'verifier',
    'issuer'
);

CREATE TABLE public.audit_anchors (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    seq bigint NOT NULL,
    hash character varying(64) NOT NULL,
    tx_hash character varying(80) NOT NULL,
    block_number bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.audit_logs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    actor_id character varying(64),
    actor_username character varying(50) NOT NULL,
    actor_role character varying(20) NOT NULL,
    action character varying(40) NOT NULL,
    target_type character varying(20),
    target_id character varying(64),
    target_label character varying(150),
    details jsonb,
    ip character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    seq bigint,
    prev_hash character varying(64),
    hash character varying(64)
);

CREATE TABLE public.identities (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    did character varying NOT NULL,
    did_status character varying DEFAULT 'active'::character varying NOT NULL,
    full_name_enc text NOT NULL,
    dob_enc text NOT NULL,
    gender_enc text NOT NULL,
    hometown_enc text NOT NULL,
    address_enc text NOT NULL,
    nationality_enc text,
    cccd_number_enc text NOT NULL,
    cccd_issue_date_enc text,
    cccd_expiry_enc text NOT NULL,
    cccd_issued_by_enc text,
    data_hash character varying NOT NULL,
    kyc_status character varying DEFAULT 'pending'::character varying NOT NULL,
    kyc_verified_at timestamp with time zone,
    kyc_score numeric(5,2),
    face_match_score numeric(5,2),
    cccd_data_json jsonb,
    cccd_hash text,
    face_result_json jsonb,
    kyc_step character varying DEFAULT 'not_started'::character varying NOT NULL,
    tx_hash character varying,
    block_number bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    cccd_front_filename text,
    cccd_back_filename text,
    face_challenge_json jsonb,
    ocr_edited_fields jsonb,
    card_photo_filename text,
    card_photo_pending_filename text,
    card_photo_updated_at timestamp with time zone,
    hash_version smallint DEFAULT '1'::smallint NOT NULL,
    review_status character varying(20) DEFAULT 'none'::character varying NOT NULL,
    review_reasons jsonb,
    review_note character varying(500),
    reviewed_by character varying(50),
    reviewed_at timestamp with time zone,
    province_code character varying(3),
    province_source character varying(10),
    integrity_status character varying(20),
    integrity_checked_at timestamp with time zone,
    integrity_detail jsonb,
    face_photo_filename text
);

CREATE TABLE public.identity_versions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    identity_id uuid NOT NULL,
    version integer NOT NULL,
    data_enc text NOT NULL,
    data_hash character varying(64) NOT NULL,
    hash_version smallint NOT NULL,
    reason character varying(30) NOT NULL,
    created_by character varying(50) NOT NULL,
    tx_hash character varying(80),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.blocked_identities (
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

CREATE INDEX idx_blocked_email ON public.blocked_identities USING btree (email_hash);

CREATE INDEX idx_blocked_phone ON public.blocked_identities USING btree (phone_hash);

CREATE INDEX idx_blocked_cccd ON public.blocked_identities USING btree (cccd_hash);

CREATE TABLE public.contact_changes (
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
    CONSTRAINT uq_contact_changes_token_hash UNIQUE (token_hash)
);

CREATE INDEX idx_contact_changes_user ON public.contact_changes USING btree (user_id, created_at);

CREATE TABLE public.refresh_tokens (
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

CREATE INDEX idx_refresh_tokens_subject ON public.refresh_tokens USING btree (subject_type, subject_id);

CREATE INDEX idx_refresh_tokens_family ON public.refresh_tokens USING btree (family_id);

CREATE TABLE public.user_consents (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    kind character varying(20) NOT NULL,
    policy_version character varying(20) NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    withdrawn_at timestamp with time zone,
    CONSTRAINT pk_user_consents PRIMARY KEY (id)
);

CREATE INDEX idx_user_consents_user_kind ON public.user_consents USING btree (user_id, kind);

CREATE TABLE public.face_attempts (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    outcome character varying(10) NOT NULL,
    reason character varying(300),
    match_score real,
    liveness_score real,
    CONSTRAINT pk_face_attempts PRIMARY KEY (id)
);

CREATE INDEX idx_face_attempts_user_time ON public.face_attempts USING btree (user_id, created_at);

CREATE TABLE public.staff_accounts (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    username character varying(50) NOT NULL,
    full_name character varying(100) NOT NULL,
    password_hash character varying NOT NULL,
    role character varying(20) DEFAULT 'manager'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    must_change_password boolean DEFAULT true NOT NULL,
    password_changed_at timestamp with time zone DEFAULT now() NOT NULL,
    failed_logins integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone,
    created_by character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    province_codes character varying(3)[] DEFAULT '{}'::character varying[] NOT NULL,
    deleted_at timestamp with time zone,
    deleted_reason character varying(500),
    deleted_by character varying(50)
);

CREATE TABLE public.staff_notifications (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    kind character varying(20) NOT NULL,
    title character varying(150) NOT NULL,
    message character varying(1000) NOT NULL,
    created_by character varying(50) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    read_at timestamp with time zone,
    staff_id character varying(64) NOT NULL
);

CREATE TABLE public.users (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    phone character varying,
    email character varying,
    first_name character varying,
    last_name character varying,
    password_hash character varying NOT NULL,
    role public.users_role_enum DEFAULT 'user'::public.users_role_enum NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    is_locked boolean DEFAULT false NOT NULL,
    locked_until timestamp with time zone,
    login_attempts integer DEFAULT 0 NOT NULL,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    password_reset_hash character varying(64),
    password_reset_expires_at timestamp with time zone,
    password_reset_requested_at timestamp with time zone
);

ALTER TABLE ONLY public.audit_anchors
    ADD CONSTRAINT "PK_0348aa5906ffaf282e114fcbb3b" PRIMARY KEY (id);

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT "PK_1bb179d048bbc581caa3b013439" PRIMARY KEY (id);

ALTER TABLE ONLY public.staff_accounts
    ADD CONSTRAINT "PK_25e92938ce9b35cca161db052ed" PRIMARY KEY (id);

ALTER TABLE ONLY public.staff_notifications
    ADD CONSTRAINT "PK_6ec031276e7f643e3795045de3e" PRIMARY KEY (id);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT "PK_7b2f8cccf4ac6a2d7e6e9e8b1f6" PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_versions
    ADD CONSTRAINT "PK_c955d0903b8a6adc3ab2ef6435b" PRIMARY KEY (id);

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT "UQ_0fcafb39fdc3239647c3a4eeeb4" UNIQUE (seq);

ALTER TABLE ONLY public.staff_accounts
    ADD CONSTRAINT "UQ_64e8fa86be63f4a57d92d4937d3" UNIQUE (username);

ALTER TABLE ONLY public.audit_anchors
    ADD CONSTRAINT "UQ_8a386d5b7490d441c29882f9a37" UNIQUE (seq);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE (email);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT "UQ_a000cca60bcf04454e727699490" UNIQUE (phone);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT "UQ_a176a3e03f881aa2f03c31cb2e3" UNIQUE (did);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT "UQ_acfe6bcda19af1e6773357c566b" UNIQUE (cccd_number_enc);

CREATE INDEX idx_audit_actor ON public.audit_logs USING btree (actor_id, created_at);

CREATE INDEX idx_audit_created_at ON public.audit_logs USING btree (created_at);

CREATE INDEX idx_audit_target ON public.audit_logs USING btree (target_id, created_at);

CREATE INDEX idx_identities_province ON public.identities USING btree (province_code, kyc_step);

CREATE INDEX idx_identities_review ON public.identities USING btree (review_status, kyc_verified_at);

CREATE INDEX idx_identities_user ON public.identities USING btree (user_id);

CREATE INDEX idx_identity_versions_identity ON public.identity_versions USING btree (identity_id, version);

CREATE INDEX idx_staff_notifications_staff ON public.staff_notifications USING btree (staff_id, created_at);

CREATE INDEX idx_users_created_at ON public.users USING btree (created_at);

CREATE INDEX idx_users_last_login ON public.users USING btree (last_login_at);

CREATE UNIQUE INDEX uq_identities_cccd_hash_completed ON public.identities USING btree (cccd_hash) WHERE ((kyc_step)::text = 'completed'::text);

ALTER TABLE ONLY public.identities
    ADD CONSTRAINT "FK_88e77c008cfcfa6a87027a99bde" FOREIGN KEY (user_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.contact_changes
    ADD CONSTRAINT fk_contact_changes_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_consents
    ADD CONSTRAINT fk_user_consents_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.face_attempts
    ADD CONSTRAINT fk_face_attempts_user FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
