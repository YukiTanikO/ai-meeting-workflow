/**
 * Database types for Supabase (mirrors supabase/migrations/*_init_schema.sql).
 * Shape follows `supabase gen types typescript` so it can be passed to
 * `createClient<Database>()` and later replaced by generated output.
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

// ---------------------------------------------------------------------------
// Enum-like unions (enforced by CHECK constraints in the DB)
// ---------------------------------------------------------------------------
export const EXTRACTION_STATUSES = ["idle", "processing", "completed", "failed"] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

export const ITEM_TYPES = ["task", "risk"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const PRIORITIES = ["high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const REVIEW_STATUSES = ["pending_review", "approved", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const EXPORT_STATUSES = ["not_exported", "exporting", "exported", "export_failed"] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

export const AUDIT_ACTIONS = [
  "extraction_started",
  "extraction_succeeded",
  "extraction_failed",
  "task_approved",
  "task_rejected",
  "task_edited",
  "export_succeeded",
  "export_failed",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------
export type Database = {
  public: {
    Tables: {
      documents: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          raw_text: string;
          content_hash: string;
          extraction_status: ExtractionStatus;
          last_error: string | null;
          processed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          raw_text: string;
          content_hash: string;
          extraction_status?: ExtractionStatus;
          last_error?: string | null;
          processed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          raw_text?: string;
          content_hash?: string;
          extraction_status?: ExtractionStatus;
          last_error?: string | null;
          processed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      extracted_tasks: {
        Row: {
          id: string;
          document_id: string;
          user_id: string;
          item_type: ItemType;
          title: string;
          description: string;
          assignee_hint: string | null;
          due_date_hint: string | null;
          priority: Priority;
          review_status: ReviewStatus;
          export_status: ExportStatus;
          external_ref_url: string | null;
          external_provider: "github" | null;
          external_id: string | null;
          export_error: string | null;
          idempotency_key: string;
          reviewed_at: string | null;
          exported_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          document_id: string;
          user_id: string;
          item_type?: ItemType;
          title: string;
          description?: string;
          assignee_hint?: string | null;
          due_date_hint?: string | null;
          priority?: Priority;
          review_status?: ReviewStatus;
          export_status?: ExportStatus;
          external_ref_url?: string | null;
          external_provider?: "github" | null;
          external_id?: string | null;
          export_error?: string | null;
          idempotency_key: string;
          reviewed_at?: string | null;
          exported_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          document_id?: string;
          user_id?: string;
          item_type?: ItemType;
          title?: string;
          description?: string;
          assignee_hint?: string | null;
          due_date_hint?: string | null;
          priority?: Priority;
          review_status?: ReviewStatus;
          export_status?: ExportStatus;
          external_ref_url?: string | null;
          external_provider?: "github" | null;
          external_id?: string | null;
          export_error?: string | null;
          idempotency_key?: string;
          reviewed_at?: string | null;
          exported_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "extracted_tasks_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "documents";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          id: string;
          user_id: string;
          document_id: string | null;
          task_id: string | null;
          action: AuditAction;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          document_id?: string | null;
          task_id?: string | null;
          action: AuditAction;
          metadata?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          document_id?: string | null;
          task_id?: string | null;
          action?: AuditAction;
          metadata?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "audit_logs_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "audit_logs_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "extracted_tasks";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      apply_extraction_result: {
        Args: {
          p_document_id: string;
          p_claimed_at: string;
          p_items: Json;
          p_log_metadata?: Json;
        };
        Returns: number;
      };
      set_task_review_status: {
        Args: {
          p_task_id: string;
          p_review_status: ReviewStatus;
          p_expected_updated_at?: string;
        };
        Returns: Json;
      };
      claim_task_export: {
        Args: { p_task_id: string };
        Returns: Json;
      };
      finish_task_export: {
        Args: {
          p_task_id: string;
          p_claimed_at: string;
          p_outcome: "exported" | "dry_run" | "failed";
          p_external_id?: string;
          p_external_url?: string;
          p_error?: string;
          p_log_metadata?: Json;
        };
        Returns: Json;
      };
      update_extracted_task: {
        Args: {
          p_task_id: string;
          p_patch: Json;
          p_expected_updated_at?: string;
        };
        Returns: Json;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

// ---------------------------------------------------------------------------
// Convenience aliases
// ---------------------------------------------------------------------------
type PublicTables = Database["public"]["Tables"];

export type Tables<T extends keyof PublicTables> = PublicTables[T]["Row"];
export type TablesInsert<T extends keyof PublicTables> = PublicTables[T]["Insert"];
export type TablesUpdate<T extends keyof PublicTables> = PublicTables[T]["Update"];

export type Document = Tables<"documents">;
export type ExtractedTask = Tables<"extracted_tasks">;
export type AuditLog = Tables<"audit_logs">;
