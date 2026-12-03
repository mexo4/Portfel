import { readFileSync } from "node:fs";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

type QueryParameter = string | number | boolean | null | string[] | number[];

export type DatabaseTransaction = {
  query: <T>(statement: string, parameters?: QueryParameter[]) => Promise<T[]>;
  execute: (statement: string, parameters?: QueryParameter[]) => Promise<void>;
};

declare global {
  var portfelPostgresPool: Pool | undefined;
  var portfelSchemaInitialization: Promise<void> | null | undefined;
}

const getDatabaseUrl = () => {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error("Brakuje zmiennej środowiskowej DATABASE_URL dla PostgreSQL.");
  }

  return databaseUrl;
};

const getConnectionString = () => {
  const databaseUrl = new URL(getDatabaseUrl());
  databaseUrl.searchParams.delete("sslmode");
  return databaseUrl.toString();
};

const getSslConfiguration = () => {
  const certificateBase64 = process.env.POSTGRES_CA_CERT_BASE64?.trim();
  const certificatePath = process.env.POSTGRES_CA_CERT_PATH?.trim();

  if (certificateBase64) {
    const certificate = Buffer.from(certificateBase64, "base64").toString("utf8");

    if (!certificate.includes("-----BEGIN CERTIFICATE-----")) {
      throw new Error("POSTGRES_CA_CERT_BASE64 nie zawiera prawidłowego certyfikatu CA.");
    }

    return {
      ca: certificate,
      rejectUnauthorized: true,
    };
  }

  if (!certificatePath) {
    return undefined;
  }

  return {
    ca: readFileSync(certificatePath, "utf8"),
    rejectUnauthorized: true,
  };
};

const getPool = () => {
  if (!globalThis.portfelPostgresPool) {
    const ssl = getSslConfiguration();

    globalThis.portfelPostgresPool = new Pool({
      // When a CA is supplied (Aiven), provide an explicit verified TLS
      // configuration. Otherwise preserve the TLS policy encoded in an
      // existing standard PostgreSQL URI (for example sslmode=require).
      connectionString: ssl ? getConnectionString() : getDatabaseUrl(),
      ...(ssl ? { ssl } : {}),
      // A small, shared pool works both on serverless runtimes and Aiven Free,
      // where each runtime should consume as few database connections as possible.
      max: 2,
      // Keep a verified TLS connection across normal route changes. Ten
      // seconds forced an avoidable Aiven handshake after a short pause.
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  }

  return globalThis.portfelPostgresPool;
};

const schemaStatements = [
  `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      display_name TEXT NOT NULL,
      email_verified_at TEXT,
      subscription_plan TEXT NOT NULL DEFAULT 'free',
      subscription_status TEXT NOT NULL DEFAULT 'active',
      subscription_updated_at TEXT,
      subscription_activated_at TEXT,
      subscription_expires_at TEXT,
      subscription_grant_source TEXT,
      user_role TEXT NOT NULL DEFAULT 'user',
      tester_access BOOLEAN NOT NULL DEFAULT FALSE,
      espi_access BOOLEAN NOT NULL DEFAULT FALSE,
      profile_json TEXT NOT NULL,
      portfolio_json TEXT NOT NULL,
      portfolio_revision INTEGER NOT NULL DEFAULT 0,
      portfolio_core_revision INTEGER NOT NULL DEFAULT -1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS user_dashboard_layouts (
      user_id TEXT PRIMARY KEY,
      layout_json TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS user_dashboard_layout_scopes (
      user_id TEXT NOT NULL,
      scope_key TEXT NOT NULL,
      desktop_layout_json TEXT NOT NULL,
      mobile_layout_json TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, scope_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_dashboard_layout_scopes_user_id ON user_dashboard_layout_scopes(user_id)",
  `
    CREATE TABLE IF NOT EXISTS user_performance_preferences (
      user_id TEXT PRIMARY KEY,
      visible_metrics_json TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  // Calculated portfolio history, kept so a reload within the hour does not
  // rebuild it. Derived from the user's portfolio, so it belongs to the user:
  // it goes with the account (cascade) and is not exported (reconstructible).
  `
    CREATE TABLE IF NOT EXISTS user_portfolio_history_cache (
      user_id TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, cache_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS auth_accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_account_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE (provider, provider_account_id)
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_auth_accounts_user_id ON auth_accounts(user_id)",
  `
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)",
  `
    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS account_deletion_challenges (
      user_id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_account_deletion_challenges_expiry ON account_deletion_challenges(expires_at)",
  // Sign-in safety: the choices are columns of their own, as the browser writes the whole profile.
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS idle_logout_minutes INTEGER",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS login_notice BOOLEAN NOT NULL DEFAULT FALSE",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_email BOOLEAN NOT NULL DEFAULT FALSE",
  "ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at TEXT",
  `
    CREATE TABLE IF NOT EXISTS sign_in_codes (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_sign_in_codes_user_id ON sign_in_codes(user_id)",
  `
    CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_user_id
      ON email_verification_tokens(user_id)
  `,
  `
    CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id
      ON password_reset_tokens(user_id)
  `,
  `
    CREATE TABLE IF NOT EXISTS user_calendar_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      scope_mode TEXT NOT NULL,
      categories_json TEXT NOT NULL,
      portfolio_ids_json TEXT NOT NULL DEFAULT '[]',
      manual_tickers_json TEXT NOT NULL DEFAULT '[]',
      access_token TEXT NOT NULL UNIQUE,
      token_hash TEXT NOT NULL UNIQUE,
      token_version INTEGER NOT NULL DEFAULT 1,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      CHECK (scope_mode IN ('ALL_GPW', 'PORTFOLIO', 'WATCHLIST', 'PORTFOLIO_AND_WATCHLIST', 'MANUAL'))
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_calendar_subscriptions_user ON user_calendar_subscriptions(user_id, updated_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_calendar_subscriptions_active_token ON user_calendar_subscriptions(token_hash) WHERE revoked_at IS NULL",
  `
    CREATE TABLE IF NOT EXISTS market_cache (
      "key" TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS core_portfolios (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL DEFAULT 'STANDARD',
      account_config_json TEXT NOT NULL DEFAULT '{}',
      base_currency TEXT NOT NULL DEFAULT 'PLN',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CONSTRAINT chk_core_portfolios_account_type
        CHECK (account_type IN ('STANDARD', 'IKE', 'IKZE', 'OKI')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `,
  "ALTER TABLE core_portfolios ADD COLUMN IF NOT EXISTS account_type TEXT NOT NULL DEFAULT 'STANDARD'",
  "ALTER TABLE core_portfolios ADD COLUMN IF NOT EXISTS account_config_json TEXT NOT NULL DEFAULT '{}'",
  `
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_core_portfolios_account_type'
      ) THEN
        ALTER TABLE core_portfolios
          ADD CONSTRAINT chk_core_portfolios_account_type
          CHECK (account_type IN ('STANDARD', 'IKE', 'IKZE', 'OKI'));
      END IF;
    END
    $$
  `,
  "CREATE INDEX IF NOT EXISTS idx_core_portfolios_user_id ON core_portfolios(user_id)",
  `
    CREATE TABLE IF NOT EXISTS portfolio_asset_quotes (
      portfolio_id TEXT NOT NULL,
      asset_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      quote_timestamp TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (portfolio_id, asset_id),
      FOREIGN KEY (portfolio_id) REFERENCES core_portfolios(id) ON DELETE CASCADE
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS core_sub_portfolios (
      id TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      name TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'PLN',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (portfolio_id) REFERENCES core_portfolios(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_core_sub_portfolios_portfolio_id ON core_sub_portfolios(portfolio_id)",
  `
    CREATE TABLE IF NOT EXISTS core_accounts (
      id TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      parent_account_id TEXT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      broker TEXT,
      currency TEXT NOT NULL DEFAULT 'PLN',
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (portfolio_id) REFERENCES core_portfolios(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_account_id) REFERENCES core_accounts(id) ON DELETE SET NULL
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_core_accounts_portfolio_id ON core_accounts(portfolio_id)",
  `
    CREATE TABLE IF NOT EXISTS core_instruments (
      id TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      type TEXT NOT NULL,
      asset_kind TEXT,
      symbol TEXT NOT NULL,
      name TEXT NOT NULL,
      market_currency TEXT NOT NULL DEFAULT 'PLN',
      provider TEXT,
      provider_id TEXT,
      isin TEXT,
      price_scale DOUBLE PRECISION,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (portfolio_id) REFERENCES core_portfolios(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_core_instruments_portfolio_id ON core_instruments(portfolio_id)",
  "CREATE INDEX IF NOT EXISTS idx_core_instruments_symbol ON core_instruments(symbol)",
  `
    CREATE TABLE IF NOT EXISTS user_watchlist_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      canonical_key TEXT NOT NULL,
      symbol TEXT NOT NULL,
      name TEXT NOT NULL,
      market_currency TEXT NOT NULL DEFAULT 'PLN',
      provider TEXT,
      provider_id TEXT,
      isin TEXT,
      core_instrument_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (core_instrument_id) REFERENCES core_instruments(id) ON DELETE SET NULL,
      UNIQUE (user_id, canonical_key)
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_user_watchlist_items_user_id ON user_watchlist_items(user_id)",
  `
    CREATE TABLE IF NOT EXISTS core_operations (
      id TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      asset_id TEXT,
      operation_type TEXT NOT NULL,
      quantity DOUBLE PRECISION,
      price DOUBLE PRECISION,
      currency TEXT NOT NULL DEFAULT 'PLN',
      exchange_rate DOUBLE PRECISION,
      fee DOUBLE PRECISION NOT NULL DEFAULT 0,
      tax DOUBLE PRECISION NOT NULL DEFAULT 0,
      amount DOUBLE PRECISION NOT NULL DEFAULT 0,
      date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (portfolio_id) REFERENCES core_portfolios(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES core_accounts(id) ON DELETE CASCADE,
      FOREIGN KEY (asset_id) REFERENCES core_instruments(id) ON DELETE SET NULL
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_core_operations_portfolio_id ON core_operations(portfolio_id)",
  "CREATE INDEX IF NOT EXISTS idx_core_operations_account_id ON core_operations(account_id)",
  "CREATE INDEX IF NOT EXISTS idx_core_operations_asset_id ON core_operations(asset_id)",
  "CREATE INDEX IF NOT EXISTS idx_core_operations_date ON core_operations(date)",
  `
    CREATE TABLE IF NOT EXISTS core_tags (
      id TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (portfolio_id) REFERENCES core_portfolios(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_core_tags_portfolio_id ON core_tags(portfolio_id)",
  `
    CREATE TABLE IF NOT EXISTS core_tag_assignments (
      id TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (portfolio_id) REFERENCES core_portfolios(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES core_tags(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_core_tag_assignments_portfolio_id ON core_tag_assignments(portfolio_id)",
  "CREATE INDEX IF NOT EXISTS idx_core_tag_assignments_target ON core_tag_assignments(target_type, target_id)",
  `
    CREATE TABLE IF NOT EXISTS core_benchmarks (
      id TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      name TEXT NOT NULL,
      symbol TEXT NOT NULL,
      kind TEXT NOT NULL,
      market_currency TEXT NOT NULL DEFAULT 'PLN',
      provider TEXT NOT NULL,
      provider_id TEXT,
      price_scale DOUBLE PRECISION,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (portfolio_id) REFERENCES core_portfolios(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_core_benchmarks_portfolio_id ON core_benchmarks(portfolio_id)",
  `
    CREATE TABLE IF NOT EXISTS corporate_event_instruments (
      id TEXT PRIMARY KEY,
      canonical_key TEXT NOT NULL UNIQUE,
      market TEXT NOT NULL,
      isin TEXT,
      ticker TEXT NOT NULL,
      company_name TEXT NOT NULL,
      last_checked_at TEXT,
      last_source_status TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_corporate_event_instruments_market_ticker ON corporate_event_instruments(market, ticker)",
  `
    CREATE TABLE IF NOT EXISTS corporate_events (
      id TEXT PRIMARY KEY,
      instrument_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      event_date TEXT NOT NULL,
      event_time TEXT,
      fiscal_period TEXT,
      fiscal_year INTEGER,
      fiscal_year_label TEXT,
      period_start TEXT,
      period_end TEXT,
      event_identity TEXT NOT NULL DEFAULT '',
      dividend_per_share DOUBLE PRECISION,
      dividend_total_per_share DOUBLE PRECISION,
      dividend_advance_per_share DOUBLE PRECISION,
      dividend_currency TEXT,
      ex_dividend_date TEXT,
      record_date TEXT,
      payment_date TEXT,
      dividend_installment INTEGER,
      general_meeting_type TEXT,
      registration_date TEXT,
      registration_date_source TEXT,
      status TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      source_published_at TEXT,
      source_type TEXT,
      source_priority INTEGER NOT NULL DEFAULT 0,
      discovered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (instrument_id) REFERENCES corporate_event_instruments(id) ON DELETE CASCADE
    )
  `,
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS event_identity TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS fiscal_year_label TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS period_start TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS period_end TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS dividend_per_share DOUBLE PRECISION",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS dividend_total_per_share DOUBLE PRECISION",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS dividend_advance_per_share DOUBLE PRECISION",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS dividend_currency TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS ex_dividend_date TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS record_date TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS payment_date TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS dividend_installment INTEGER",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS general_meeting_type TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS registration_date TEXT",
  "ALTER TABLE corporate_events ADD COLUMN IF NOT EXISTS registration_date_source TEXT",
  `
    UPDATE corporate_events
    SET event_identity = event_type || ':' || COALESCE(fiscal_period, '') || ':' || COALESCE(fiscal_year::TEXT, '')
    WHERE event_identity IS NULL OR event_identity = ''
  `,
  "ALTER TABLE corporate_events ALTER COLUMN event_identity SET DEFAULT ''",
  "ALTER TABLE corporate_events ALTER COLUMN event_identity SET NOT NULL",
  "DROP INDEX IF EXISTS idx_corporate_events_active_identity",
  `
    CREATE UNIQUE INDEX IF NOT EXISTS idx_corporate_events_active_identity
    ON corporate_events(instrument_id, event_type, event_identity)
    WHERE active = TRUE
  `,
  "CREATE INDEX IF NOT EXISTS idx_corporate_events_date ON corporate_events(event_date) WHERE active = TRUE",
  `
    CREATE INDEX IF NOT EXISTS idx_corporate_events_general_meeting_lookup
    ON corporate_events(instrument_id, general_meeting_type, event_date)
    WHERE event_type = 'GENERAL_MEETING'
  `,
  `
    CREATE TABLE IF NOT EXISTS corporate_event_sources (
      id TEXT PRIMARY KEY,
      corporate_event_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_url TEXT NOT NULL,
      source_published_at TEXT,
      source_priority INTEGER NOT NULL DEFAULT 0,
      discovered_at TEXT NOT NULL,
      FOREIGN KEY (corporate_event_id) REFERENCES corporate_events(id) ON DELETE CASCADE,
      UNIQUE (corporate_event_id, source_url)
    )
  `,
  "ALTER TABLE corporate_event_sources ADD COLUMN IF NOT EXISTS source_title TEXT",
  "ALTER TABLE corporate_event_sources ADD COLUMN IF NOT EXISTS confirms_amount BOOLEAN NOT NULL DEFAULT FALSE",
  "ALTER TABLE corporate_event_sources ADD COLUMN IF NOT EXISTS confirms_record_date BOOLEAN NOT NULL DEFAULT FALSE",
  "ALTER TABLE corporate_event_sources ADD COLUMN IF NOT EXISTS confirms_payment_date BOOLEAN NOT NULL DEFAULT FALSE",
  "ALTER TABLE corporate_event_sources ADD COLUMN IF NOT EXISTS confirms_status BOOLEAN NOT NULL DEFAULT FALSE",
  "CREATE INDEX IF NOT EXISTS idx_corporate_event_sources_event_id ON corporate_event_sources(corporate_event_id)",
  `
    CREATE TABLE IF NOT EXISTS corporate_event_source_checks (
      id TEXT PRIMARY KEY,
      instrument_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_url TEXT NOT NULL,
      last_checked_at TEXT NOT NULL,
      last_status TEXT NOT NULL,
      last_duration_ms INTEGER,
      FOREIGN KEY (instrument_id) REFERENCES corporate_event_instruments(id) ON DELETE CASCADE,
      UNIQUE (instrument_id, source_url)
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_corporate_event_source_checks_instrument_id ON corporate_event_source_checks(instrument_id)",
  `
    CREATE TABLE IF NOT EXISTS corporate_event_history (
      id TEXT PRIMARY KEY,
      corporate_event_id TEXT NOT NULL,
      previous_event_date TEXT NOT NULL,
      next_event_date TEXT NOT NULL,
      source_url TEXT,
      detected_at TEXT NOT NULL,
      FOREIGN KEY (corporate_event_id) REFERENCES corporate_events(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_corporate_event_history_event_id ON corporate_event_history(corporate_event_id)",
  `
    CREATE TABLE IF NOT EXISTS corporate_event_projection_changes (
      id TEXT PRIMARY KEY,
      corporate_event_id TEXT NOT NULL,
      previous_row JSONB NOT NULL,
      reason TEXT NOT NULL,
      source_url TEXT NOT NULL,
      changed_at TEXT NOT NULL,
      FOREIGN KEY (corporate_event_id) REFERENCES corporate_events(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_corporate_event_projection_changes_event_id ON corporate_event_projection_changes(corporate_event_id)",
  `
    CREATE TABLE IF NOT EXISTS espi_reports (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      issuer_id TEXT,
      issuer_name TEXT NOT NULL,
      market TEXT NOT NULL DEFAULT 'UNKNOWN',
      source_ticker TEXT,
      source_isin TEXT,
      report_number TEXT,
      report_type TEXT NOT NULL,
      published_at TEXT NOT NULL,
      source_title TEXT NOT NULL,
      title TEXT NOT NULL,
      body_text TEXT NOT NULL,
      legal_basis TEXT,
      category TEXT NOT NULL,
      source_url TEXT NOT NULL,
      is_correction BOOLEAN NOT NULL DEFAULT FALSE,
      correction_target_report_number TEXT,
      correction_of_report_id TEXT,
      corporate_events_projection_status TEXT,
      corporate_events_projected_at TEXT,
      discovered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (issuer_id) REFERENCES corporate_event_instruments(id) ON DELETE SET NULL,
      FOREIGN KEY (correction_of_report_id) REFERENCES espi_reports(id) ON DELETE SET NULL,
      UNIQUE (source, source_id),
      UNIQUE (source_url)
    )
  `,
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS corporate_events_projection_status TEXT",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS corporate_events_projected_at TEXT",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS corporate_events_projection_version INTEGER",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS dividend_projection_status TEXT",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS dividend_projected_at TEXT",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS dividend_projection_version INTEGER",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS report_schedule_projection_status TEXT",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS report_schedule_projected_at TEXT",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS report_schedule_projection_version INTEGER",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS report_schedule_review_reasons JSONB NOT NULL DEFAULT '[]'::jsonb",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS issuer_metadata_version INTEGER",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS issuer_metadata_checked_at TEXT",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS source_checked_at TEXT",
  "ALTER TABLE espi_reports ADD COLUMN IF NOT EXISTS market TEXT NOT NULL DEFAULT 'UNKNOWN'",
  `
    UPDATE espi_reports
    SET market = CASE
      WHEN source_id LIKE 'newconnect:%' THEN 'NEWCONNECT'
      WHEN source_id LIKE 'gpw:%' THEN 'GPW'
      ELSE COALESCE((SELECT market FROM corporate_event_instruments issuer WHERE issuer.id = espi_reports.issuer_id), 'UNKNOWN')
    END
    WHERE market IS NULL OR market = 'UNKNOWN'
  `,
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_published ON espi_reports(published_at DESC, id DESC)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_market_published ON espi_reports(market, published_at DESC, id DESC)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_issuer_published ON espi_reports(issuer_id, published_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_isin_published ON espi_reports(source_isin, published_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_ticker_published ON espi_reports(source_ticker, published_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_category_published ON espi_reports(category, published_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_type_published ON espi_reports(report_type, published_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_projection_queue ON espi_reports(source, market, corporate_events_projection_version, published_at)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_dividend_projection_queue ON espi_reports(source, market, dividend_projection_version, published_at)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_schedule_projection_queue ON espi_reports(source, market, report_schedule_projection_version, published_at)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_issuer_metadata_queue ON espi_reports(source, issuer_metadata_version, published_at)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_source_checked ON espi_reports(source, source_checked_at)",
  "CREATE INDEX IF NOT EXISTS idx_espi_reports_correction_of ON espi_reports(correction_of_report_id) WHERE correction_of_report_id IS NOT NULL",
  // An administrator's decision about one report date notice (publish these dates / the calendar is right).
  // It belongs to the notice, so every later reading of the notice keeps it.
  `
    CREATE TABLE IF NOT EXISTS report_date_approvals (
      id TEXT PRIMARY KEY,
      espi_report_id TEXT NOT NULL,
      action TEXT NOT NULL,
      event_type TEXT,
      fiscal_period TEXT,
      fiscal_year_label TEXT,
      event_date TEXT,
      approved_by TEXT NOT NULL,
      approved_at TEXT NOT NULL,
      FOREIGN KEY (espi_report_id) REFERENCES espi_reports(id) ON DELETE CASCADE
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_report_date_approvals_report ON report_date_approvals(espi_report_id)",
  `
    CREATE INDEX IF NOT EXISTS idx_espi_reports_search
    ON espi_reports USING GIN (
      to_tsvector(
        'simple'::regconfig,
        COALESCE(issuer_name, '') || ' ' || COALESCE(source_ticker, '') || ' ' ||
        COALESCE(report_number, '') || ' ' || COALESCE(title, '') || ' ' || COALESCE(body_text, '')
      )
    )
  `,
  `
    CREATE TABLE IF NOT EXISTS espi_report_attachments (
      id TEXT PRIMARY KEY,
      espi_report_id TEXT NOT NULL,
      name TEXT NOT NULL,
      media_type TEXT,
      size_label TEXT,
      source_url TEXT NOT NULL,
      discovered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (espi_report_id) REFERENCES espi_reports(id) ON DELETE CASCADE,
      UNIQUE (espi_report_id, source_url)
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_espi_attachments_report ON espi_report_attachments(espi_report_id)",
  // Storing a report looks its attachments up by address.
  "CREATE INDEX IF NOT EXISTS idx_espi_attachments_url ON espi_report_attachments(source_url)",
  `
    CREATE TABLE IF NOT EXISTS espi_sync_state (
      source TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      last_checked_at TEXT,
      last_success_at TEXT,
      last_overlap_at TEXT,
      last_error_code TEXT,
      next_backfill_page INTEGER NOT NULL DEFAULT 1,
      backfill_complete BOOLEAN NOT NULL DEFAULT FALSE,
      lock_token TEXT,
      lock_expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `,
  "ALTER TABLE espi_sync_state ADD COLUMN IF NOT EXISTS last_overlap_at TEXT",
  // The result of a completeness check, on the row that is kept for it.
  "ALTER TABLE espi_sync_state ADD COLUMN IF NOT EXISTS details TEXT",
  `
    CREATE TABLE IF NOT EXISTS portfolio_engine_cache (
      "key" TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `,
  "CREATE INDEX IF NOT EXISTS idx_portfolio_engine_cache_portfolio_id ON portfolio_engine_cache(portfolio_id)",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_plan TEXT NOT NULL DEFAULT 'free'",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'active'",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_updated_at TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_activated_at TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_expires_at TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_grant_source TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS user_role TEXT NOT NULL DEFAULT 'user'",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS tester_access BOOLEAN NOT NULL DEFAULT FALSE",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS espi_access BOOLEAN NOT NULL DEFAULT FALSE",
  `CREATE TABLE IF NOT EXISTS auth_rate_limit_buckets (
    bucket_hash TEXT NOT NULL,
    window_started_at TIMESTAMPTZ NOT NULL,
    hit_count INTEGER NOT NULL,
    PRIMARY KEY (bucket_hash, window_started_at)
  )`,
  "CREATE INDEX IF NOT EXISTS idx_auth_rate_limit_window ON auth_rate_limit_buckets(window_started_at)",
  `CREATE TABLE IF NOT EXISTS auth_rate_limit_maintenance (
    maintenance_key TEXT PRIMARY KEY,
    last_cleaned_at TIMESTAMPTZ NOT NULL
  )`,
  `INSERT INTO auth_rate_limit_maintenance (maintenance_key, last_cleaned_at)
   VALUES ('auth-rate-limit', now()) ON CONFLICT (maintenance_key) DO NOTHING`,
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS portfolio_revision INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS portfolio_core_revision INTEGER NOT NULL DEFAULT -1",
  "ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL",
] as const;

export const initializeDatabase = async () => {
  if (!globalThis.portfelSchemaInitialization) {
    globalThis.portfelSchemaInitialization = (async () => {
      const client = await getPool().connect();

      try {
        await client.query("BEGIN");
        // These are independent idempotent schema guards. Sending them as one
        // PostgreSQL batch removes one Aiven round-trip per table and index.
        await client.query(
          schemaStatements.map((statement) => `${statement.trim()};`).join("\n")
        );
        await client.query("COMMIT");
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Preserve the original initialization error.
        }
        throw error;
      } finally {
        client.release();
      }
    })().catch((error) => {
      globalThis.portfelSchemaInitialization = null;
      throw error;
    });
  }

  return globalThis.portfelSchemaInitialization;
};

export const query = async <T>(
  statement: string,
  parameters: QueryParameter[] = []
) => {
  await initializeDatabase();
  const result = await getPool().query<T & QueryResultRow>(statement, parameters);
  return result.rows;
};

export const queryOne = async <T>(
  statement: string,
  parameters: QueryParameter[] = []
) => {
  const rows = await query<T>(statement, parameters);
  return rows[0];
};

export const execute = async (
  statement: string,
  parameters: QueryParameter[] = []
) => {
  await query<Record<string, never>>(statement, parameters);
};

const createTransaction = (client: PoolClient): DatabaseTransaction => ({
  query: async <T>(statement: string, parameters: QueryParameter[] = []) => {
    const result = await client.query<T & QueryResultRow>(statement, parameters);
    return result.rows;
  },
  execute: async (statement: string, parameters: QueryParameter[] = []) => {
    await client.query(statement, parameters);
  },
});

export const withTransaction = async <T>(
  callback: (transaction: DatabaseTransaction) => Promise<T>
) => {
  await initializeDatabase();
  const client = await getPool().connect();

  try {
    await client.query("BEGIN");
    const result = await callback(createTransaction(client));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The original database error is more useful to the caller.
    }

    throw error;
  } finally {
    client.release();
  }
};
