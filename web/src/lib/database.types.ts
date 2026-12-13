
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "account_moves": {
                  Row: {
                    "anon_user": string,"expires_at": string,"ticket": string
                  }
                  ComputedFields: never
                  Insert: {
                    "anon_user": string,"expires_at"?: string,"ticket"?: string
                  }
                  Update: {
                    "anon_user"?: string,"expires_at"?: string,"ticket"?: string
                  }
                  Relationships: [
                    
                  ]
                },"agreements": {
                  Row: {
                    "agreed_at": string,"terms_version": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agreed_at"?: string,"terms_version": number,"user_id": string
                  }
                  Update: {
                    "agreed_at"?: string,"terms_version"?: number,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"decisions": {
                  Row: {
                    "answer": string | null,"answered_at": string | null,"answered_by": string | null,"answered_by_user": string | null,"assignee": string | null,"blocking": boolean,"brief": NonNullable<Json>,"call_id": string | null,"claim_id": string | null,"claimed_at": string | null,"closed_reason": string | null,"created_at": string,"deadline": string | null,"delivered_at": string | null,"fallback": string | null,"id": string,"kind": string,"multi_select": boolean,"note": string | null,"options": NonNullable<Json>,"part": number | null,"picks": (string)[] | null,"question": string,"recommendation": string | null,"recommendation_reason": string | null,"role": string | null,"session_id": string,"source": string,"status": string,"tool_use_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "answer"?: string | null,"answered_at"?: string | null,"answered_by"?: string | null,"answered_by_user"?: string | null,"assignee"?: string | null,"blocking"?: boolean,"brief"?: NonNullable<Json>,"call_id"?: string | null,"claim_id"?: string | null,"claimed_at"?: string | null,"closed_reason"?: string | null,"created_at"?: string,"deadline"?: string | null,"delivered_at"?: string | null,"fallback"?: string | null,"id"?: string,"kind"?: string,"multi_select"?: boolean,"note"?: string | null,"options"?: NonNullable<Json>,"part"?: number | null,"picks"?: (string)[] | null,"question": string,"recommendation"?: string | null,"recommendation_reason"?: string | null,"role"?: string | null,"session_id": string,"source": string,"status"?: string,"tool_use_id"?: string | null
                  }
                  Update: {
                    "answer"?: string | null,"answered_at"?: string | null,"answered_by"?: string | null,"answered_by_user"?: string | null,"assignee"?: string | null,"blocking"?: boolean,"brief"?: NonNullable<Json>,"call_id"?: string | null,"claim_id"?: string | null,"claimed_at"?: string | null,"closed_reason"?: string | null,"created_at"?: string,"deadline"?: string | null,"delivered_at"?: string | null,"fallback"?: string | null,"id"?: string,"kind"?: string,"multi_select"?: boolean,"note"?: string | null,"options"?: NonNullable<Json>,"part"?: number | null,"picks"?: (string)[] | null,"question"?: string,"recommendation"?: string | null,"recommendation_reason"?: string | null,"role"?: string | null,"session_id"?: string,"source"?: string,"status"?: string,"tool_use_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "decisions_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"device_links": {
                  Row: {
                    "code": string,"created_at": string,"expires_at": string,"key_hash": string | null,"platform": string,"token": string,"used_at": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"expires_at"?: string,"key_hash"?: string | null,"platform"?: string,"token"?: string,"used_at"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"expires_at"?: string,"key_hash"?: string | null,"platform"?: string,"token"?: string,"used_at"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"devices": {
                  Row: {
                    "created_at": string,"id": string,"key_hash": string,"last_used_at": string | null,"platform": string,"revoked_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"key_hash": string,"last_used_at"?: string | null,"platform"?: string,"revoked_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"key_hash"?: string,"last_used_at"?: string | null,"platform"?: string,"revoked_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"file_texts": {
                  Row: {
                    "file_id": number,"hunks": Json | null,"session_id": string,"text": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "file_id": number,"hunks"?: Json | null,"session_id": string,"text"?: string | null
                  }
                  Update: {
                    "file_id"?: number,"hunks"?: Json | null,"session_id"?: string,"text"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "file_texts_file_id_fkey"
      columns: ["file_id"]
isOneToOne: true
      referencedRelation: "files"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "file_texts_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"files": {
                  Row: {
                    "created": boolean,"created_at": string,"decision_id": string | null,"id": number,"path": string,"session_id": string,"step_id": number | null,"too_big": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "created"?: boolean,"created_at"?: string,"decision_id"?: string | null,"id"?: never,"path": string,"session_id": string,"step_id"?: number | null,"too_big"?: boolean
                  }
                  Update: {
                    "created"?: boolean,"created_at"?: string,"decision_id"?: string | null,"id"?: never,"path"?: string,"session_id"?: string,"step_id"?: number | null,"too_big"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "files_decision_id_fkey"
      columns: ["decision_id"]
isOneToOne: false
      referencedRelation: "decisions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "files_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "files_step_id_fkey"
      columns: ["step_id"]
isOneToOne: true
      referencedRelation: "steps"
      referencedColumns: ["id"]
    }
                  ]
                },"links": {
                  Row: {
                    "created_at": string,"decision_id": string | null,"open_to_anyone": string | null,"revoked_at": string | null,"session_id": string,"token": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"decision_id"?: string | null,"open_to_anyone"?: string | null,"revoked_at"?: string | null,"session_id": string,"token"?: string
                  }
                  Update: {
                    "created_at"?: string,"decision_id"?: string | null,"open_to_anyone"?: string | null,"revoked_at"?: string | null,"session_id"?: string,"token"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "links_decision_id_session_id_fkey"
      columns: ["decision_id","session_id"]
isOneToOne: false
      referencedRelation: "decisions"
      referencedColumns: ["id","session_id"]
    },{
      foreignKeyName: "links_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"notification_settings": {
                  Row: {
                    "briefs_to_me": boolean,"briefs_to_team": boolean,"invites": boolean,"sessions_to_me": boolean,"sessions_to_team": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "briefs_to_me"?: boolean,"briefs_to_team"?: boolean,"invites"?: boolean,"sessions_to_me"?: boolean,"sessions_to_team"?: boolean,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "briefs_to_me"?: boolean,"briefs_to_team"?: boolean,"invites"?: boolean,"sessions_to_me"?: boolean,"sessions_to_team"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"plugin_settings": {
                  Row: {
                    "ask_every_brief": boolean,"files_off": boolean,"gated_default": boolean,"gated_extra": (string)[],"updated_at": string,"user_id": string,"wake_off": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "ask_every_brief"?: boolean,"files_off"?: boolean,"gated_default"?: boolean,"gated_extra"?: (string)[],"updated_at"?: string,"user_id": string,"wake_off"?: boolean
                  }
                  Update: {
                    "ask_every_brief"?: boolean,"files_off"?: boolean,"gated_default"?: boolean,"gated_extra"?: (string)[],"updated_at"?: string,"user_id"?: string,"wake_off"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"display_name": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"sends": {
                  Row: {
                    "created_at": string,"id": string,"link_token": string,"recipient": string,"sender": string,"team_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"link_token": string,"recipient": string,"sender": string,"team_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"link_token"?: string,"recipient"?: string,"sender"?: string,"team_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "sends_link_token_fkey"
      columns: ["link_token"]
isOneToOne: false
      referencedRelation: "links"
      referencedColumns: ["token"]
    },{
      foreignKeyName: "sends_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"sessions": {
                  Row: {
                    "claude_session_id": string,"created_at": string,"ended_at": string | null,"host_name": string | null,"host_user": string | null,"id": string,"project": string | null,"skills": NonNullable<Json>,"status": string,"title": string | null,"viewers_answer_prompts": boolean,"viewers_answer_questions": boolean,"viewers_send_notes": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "claude_session_id": string,"created_at"?: string,"ended_at"?: string | null,"host_name"?: string | null,"host_user"?: string | null,"id"?: string,"project"?: string | null,"skills"?: NonNullable<Json>,"status"?: string,"title"?: string | null,"viewers_answer_prompts"?: boolean,"viewers_answer_questions"?: boolean,"viewers_send_notes"?: boolean
                  }
                  Update: {
                    "claude_session_id"?: string,"created_at"?: string,"ended_at"?: string | null,"host_name"?: string | null,"host_user"?: string | null,"id"?: string,"project"?: string | null,"skills"?: NonNullable<Json>,"status"?: string,"title"?: string | null,"viewers_answer_prompts"?: boolean,"viewers_answer_questions"?: boolean,"viewers_send_notes"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"steers": {
                  Row: {
                    "author_name": string,"author_user": string | null,"body": string,"claim_id": string | null,"claimed_at": string | null,"created_at": string,"delivered_at": string | null,"id": number,"session_id": string,"skill": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "author_name": string,"author_user"?: string | null,"body": string,"claim_id"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"delivered_at"?: string | null,"id"?: never,"session_id": string,"skill"?: string | null
                  }
                  Update: {
                    "author_name"?: string,"author_user"?: string | null,"body"?: string,"claim_id"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"delivered_at"?: string | null,"id"?: never,"session_id"?: string,"skill"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "steers_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"steps": {
                  Row: {
                    "agent_id": string | null,"content": string | null,"detail": string | null,"duration_ms": number | null,"finished_at": string | null,"id": number,"kind": string,"prompt_id": string | null,"session_id": string,"started_at": string,"status": string | null,"summary": string,"tool_name": string | null,"tool_use_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "agent_id"?: string | null,"content"?: string | null,"detail"?: string | null,"duration_ms"?: number | null,"finished_at"?: string | null,"id"?: never,"kind": string,"prompt_id"?: string | null,"session_id": string,"started_at"?: string,"status"?: string | null,"summary": string,"tool_name"?: string | null,"tool_use_id"?: string | null
                  }
                  Update: {
                    "agent_id"?: string | null,"content"?: string | null,"detail"?: string | null,"duration_ms"?: number | null,"finished_at"?: string | null,"id"?: never,"kind"?: string,"prompt_id"?: string | null,"session_id"?: string,"started_at"?: string,"status"?: string | null,"summary"?: string,"tool_name"?: string | null,"tool_use_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "steps_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"team_invitations": {
                  Row: {
                    "accepted_at": string | null,"created_at": string,"declined_at": string | null,"email": string,"expires_at": string,"id": string,"invited_by": string | null,"revoked_at": string | null,"role": string | null,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"created_at"?: string,"declined_at"?: string | null,"email": string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"revoked_at"?: string | null,"role"?: string | null,"team_id": string
                  }
                  Update: {
                    "accepted_at"?: string | null,"created_at"?: string,"declined_at"?: string | null,"email"?: string,"expires_at"?: string,"id"?: string,"invited_by"?: string | null,"revoked_at"?: string | null,"role"?: string | null,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_invitations_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"team_invites": {
                  Row: {
                    "created_at": string,"created_by": string | null,"revoked_at": string | null,"team_id": string,"token": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"revoked_at"?: string | null,"team_id": string,"token"?: string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"revoked_at"?: string | null,"team_id"?: string,"token"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_invites_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"team_members": {
                  Row: {
                    "joined_at": string,"role": string | null,"team_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "joined_at"?: string,"role"?: string | null,"team_id": string,"user_id": string
                  }
                  Update: {
                    "joined_at"?: string,"role"?: string | null,"team_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_members_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"team_sends": {
                  Row: {
                    "created_at": string,"id": string,"link_token": string,"sender": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"link_token": string,"sender": string,"team_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"link_token"?: string,"sender"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "team_sends_link_token_fkey"
      columns: ["link_token"]
isOneToOne: false
      referencedRelation: "links"
      referencedColumns: ["token"]
    },{
      foreignKeyName: "team_sends_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                },"teams": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"owner_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"owner_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"owner_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"viewer_permissions": {
                  Row: {
                    "answer_prompts": boolean,"answer_questions": boolean,"send_notes": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer_prompts"?: boolean,"answer_questions"?: boolean,"send_notes"?: boolean,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "answer_prompts"?: boolean,"answer_questions"?: boolean,"send_notes"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"viewers": {
                  Row: {
                    "display_name": string,"joined_at": string,"link_token": string,"session_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "display_name": string,"joined_at"?: string,"link_token": string,"session_id": string,"user_id": string
                  }
                  Update: {
                    "display_name"?: string,"joined_at"?: string,"link_token"?: string,"session_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "viewers_link_token_fkey"
      columns: ["link_token"]
isOneToOne: false
      referencedRelation: "links"
      referencedColumns: ["token"]
    },{
      foreignKeyName: "viewers_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_invitation":
{ Args: { "p_invitation_id": string }; Returns: string
                           },
"account_email":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"account_teammates":
{ Args: { "p_user": string }; Returns: {
              "display_name": string,"role": string,"team_id": string,"team_name": string,"user_id": string
            }[]
                           },
"account_teams":
{ Args: { "p_user": string }; Returns: {
              "member_count": number,"team_id": string,"team_name": string
            }[]
                           },
"ack_answers":
{ Args: { "p_claim_id": string,"p_claude_session_id": string }; Returns: number
                           },
"ack_steers":
{ Args: { "p_claim_id": string,"p_claude_session_id": string }; Returns: number
                           },
"agree_to_terms":
{ Args: { "p_version": number }; Returns: {
              "agreed_at": string,
"terms_version": number,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "agreements"
        isOneToOne: true
        isSetofReturn: false
      } },
"answer_decision":
{ Args: { "p_answer": string,"p_decision_id": string,"p_note"?: string }; Returns: {
              "answer": string | null,
"answered_at": string | null,
"answered_by": string | null,
"answered_by_user": string | null,
"assignee": string | null,
"blocking": boolean,
"brief": NonNullable<Json>,
"call_id": string | null,
"claim_id": string | null,
"claimed_at": string | null,
"closed_reason": string | null,
"created_at": string,
"deadline": string | null,
"delivered_at": string | null,
"fallback": string | null,
"id": string,
"kind": string,
"multi_select": boolean,
"note": string | null,
"options": NonNullable<Json>,
"part": number | null,
"picks": (string)[] | null,
"question": string,
"recommendation": string | null,
"recommendation_reason": string | null,
"role": string | null,
"session_id": string,
"source": string,
"status": string,
"tool_use_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "decisions"
        isOneToOne: true
        isSetofReturn: false
      } },
"answer_question":
{ Args: { "p_decision_id": string,"p_note"?: string,"p_picks": (string)[] }; Returns: {
              "answer": string | null,
"answered_at": string | null,
"answered_by": string | null,
"answered_by_user": string | null,
"assignee": string | null,
"blocking": boolean,
"brief": NonNullable<Json>,
"call_id": string | null,
"claim_id": string | null,
"claimed_at": string | null,
"closed_reason": string | null,
"created_at": string,
"deadline": string | null,
"delivered_at": string | null,
"fallback": string | null,
"id": string,
"kind": string,
"multi_select": boolean,
"note": string | null,
"options": NonNullable<Json>,
"part": number | null,
"picks": (string)[] | null,
"question": string,
"recommendation": string | null,
"recommendation_reason": string | null,
"role": string | null,
"session_id": string,
"source": string,
"status": string,
"tool_use_id": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "decisions"
        isOneToOne: true
        isSetofReturn: false
      } },
"approval_result":
{ Args: { "p_claude_session_id": string,"p_close"?: string,"p_duration_ms"?: number,"p_tool_use_id": string }; Returns: {
              "answer": string,"answered_by": string,"closed_reason": string,"note": string,"status": string
            }[]
                           },
"approve_device_link":
{ Args: { "p_token": string }; Returns: {
              "device_id": string,"platform": string
            }[]
                           },
"begin_account_move":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"can_view_session":
{ Args: { "p_session_id": string }; Returns: boolean
                           },
"cancel_invitation":
{ Args: { "p_invitation_id": string }; Returns: undefined
                           },
"claim_answers":
{ Args: { "p_claude_session_id": string }; Returns: {
              "answer": string,"answered_by": string,"claim_id": string,"decision_id": string,"note": string,"options": (string)[],"question": string,"recommendation": string,"repeat": boolean
            }[]
                           },
"claim_delivery":
{ Args: { "p_claude_session_id": string }; Returns: Json
                           },
"claim_device_code":
{ Args: { "p_code": string,"p_key_hash": string,"p_platform"?: string }; Returns: {
              "display_name": string,"email": string,"user_id": string
            }[]
                           },
"claim_steers":
{ Args: { "p_claim_id": string,"p_claude_session_id": string }; Returns: {
              "author_name": string,"body": string,"created_at": string,"repeat": boolean,"skill": string,"steer_id": number
            }[]
                           },
"create_approval":
{ Args: { "p_brief"?: Json,"p_claude_session_id": string,"p_question": string,"p_tool_use_id": string,"p_wait"?: string }; Returns: {
              "decision_id": string,"reused": boolean
            }[]
                           },
"create_decision":
{ Args: { "p_assignee"?: string,"p_blocking"?: boolean,"p_brief"?: Json,"p_claude_session_id": string,"p_options"?: Json,"p_question": string,"p_recommendation"?: string,"p_recommendation_reason"?: string,"p_role"?: string,"p_source"?: string,"p_tool_use_id"?: string }; Returns: {
              "decision_id": string,"reused": boolean,"token": string
            }[]
                           },
"create_device_code":
{ Args: Record<PropertyKey, never>; Returns: {
              "code": string,"expires_at": string
            }[]
                           },
"create_questions":
{ Args: { "p_call_id": string,"p_claude_session_id": string,"p_questions": Json,"p_wait"?: string }; Returns: {
              "decision_id": string,"part": number,"reused": boolean
            }[]
                           },
"create_team":
{ Args: { "p_name": string }; Returns: {
              "team_id": string,"token": string
            }[]
                           },
"decline_invitation":
{ Args: { "p_invitation_id": string }; Returns: undefined
                           },
"delete_ended_sessions":
{ Args: { "p_after": string }; Returns: number
                           },
"delete_team":
{ Args: { "p_team_id": string }; Returns: undefined
                           },
"device_account":
{ Args: { "p_key_hash": string }; Returns: {
              "display_name": string,"user_id": string
            }[]
                           },
"device_link_info":
{ Args: { "p_token": string }; Returns: {
              "code": string,"expires_at": string,"platform": string
            }[]
                           },
"end_idle_sessions":
{ Args: { "p_idle": string }; Returns: number
                           },
"finish_account_move":
{ Args: { "p_ticket": string }; Returns: {
              "display_name": string,"moved": number
            }[]
                           },
"invite_to_team":
{ Args: { "p_email": string,"p_role"?: string,"p_team_id": string }; Returns: string
                           },
"is_account":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_team_member":
{ Args: { "p_team_id": string,"p_user_id": string }; Returns: boolean
                           },
"join_session":
{ Args: { "p_display_name"?: string,"p_token": string }; Returns: {
              "decision_id": string,"is_host": boolean,"session_id": string
            }[]
                           },
"join_team":
{ Args: { "p_token": string }; Returns: string
                           },
"leave_team":
{ Args: { "p_team_id": string }; Returns: undefined
                           },
"link_audience":
{ Args: { "p_token": string }; Returns: {
              "kind": string,"name": string
            }[]
                           },
"link_open_to":
{ Args: { "p_token": string,"p_user": string }; Returns: boolean
                           },
"link_status":
{ Args: { "p_token": string }; Returns: string
                           },
"live_team_invite":
{ Args: { "p_by": string,"p_team_id": string }; Returns: string
                           },
"my_invitations":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"expires_at": string,"invitation_id": string,"invited_by_name": string,"member_count": number,"role": string,"team_id": string,"team_name": string
            }[]
                           },
"my_joined_link":
{ Args: { "p_decision_id"?: string,"p_session_id": string }; Returns: {
              "decision_id": string,"token": string
            }[]
                           },
"my_sent_links":
{ Args: Record<PropertyKey, never>; Returns: {
              "by_name": boolean,"decision_id": string,"sender_name": string,"sent_at": string,"session_id": string,"team_name": string,"token": string
            }[]
                           },
"my_sessions":
{ Args: Record<PropertyKey, never>; Returns: {
              "host_name": string,"is_host": boolean,"joined": boolean,"last_active_at": string,"link_kind": string,"project": string,"sender_name": string,"session_id": string,"started_at": string,"team_name": string,"token": string
            }[]
                           },
"my_teams":
{ Args: Record<PropertyKey, never>; Returns: {
              "display_name": string,"is_me": boolean,"is_owner": boolean,"joined_at": string,"role": string,"team_created_at": string,"team_id": string,"team_name": string,"user_id": string
            }[]
                           },
"needs_me":
{ Args: Record<PropertyKey, never>; Returns: {
              "asked_at": string,"decision_id": string,"for_me": boolean,"host_name": string,"link_kind": string,"own_link": boolean,"project": string,"question": string,"sender_name": string,"session_id": string,"team_name": string,"token": string
            }[]
                           },
"new_device_code":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"notify_inbox":
{ Args: { "p_user": string }; Returns: undefined
                           },
"open_link":
{ Args: { "p_token": string }; Returns: boolean
                           },
"profile_name":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"question_result":
{ Args: { "p_call_id": string,"p_claude_session_id": string,"p_close"?: string,"p_picks"?: Json }; Returns: {
              "answer": string,"answered_by": string,"closed_reason": string,"decision_id": string,"note": string,"part": number,"picks": (string)[],"status": string
            }[]
                           },
"record_and_claim":
{ Args: { "p_agent_id"?: string,"p_claude_session_id": string,"p_content"?: string,"p_detail"?: string,"p_duration_ms"?: number,"p_event": string,"p_kind"?: string,"p_prompt_id"?: string,"p_summary"?: string,"p_tool_name"?: string,"p_tool_use_id"?: string }; Returns: Json
                           },
"record_brief_files":
{ Args: { "p_claude_session_id": string,"p_decision_id": string,"p_files": Json }; Returns: number
                           },
"record_file":
{ Args: { "p_claude_session_id": string,"p_created": boolean,"p_hunks": Json,"p_path": string,"p_text": string,"p_too_big": boolean,"p_tool_use_id": string }; Returns: number
                           },
"record_step":
{ Args: { "p_agent_id"?: string,"p_claude_session_id": string,"p_content"?: string,"p_detail"?: string,"p_duration_ms"?: number,"p_event": string,"p_kind"?: string,"p_prompt_id"?: string,"p_summary"?: string,"p_tool_name"?: string,"p_tool_use_id"?: string }; Returns: number
                           },
"remove_member":
{ Args: { "p_team_id": string,"p_user_id": string }; Returns: undefined
                           },
"reset_team_invite":
{ Args: { "p_team_id": string }; Returns: string
                           },
"revoke_device":
{ Args: { "p_device_id": string }; Returns: undefined
                           },
"send_steer":
{ Args: { "p_body": string,"p_session_id": string,"p_skill"?: string }; Returns: {
              "author_name": string,
"author_user": string | null,
"body": string,
"claim_id": string | null,
"claimed_at": string | null,
"created_at": string,
"delivered_at": string | null,
"id": number,
"session_id": string,
"skill": string | null
            }
                          SetofOptions: {
        from: "*"
        to: "steers"
        isOneToOne: true
        isSetofReturn: false
      } },
"send_to_team":
{ Args: { "p_link_token": string,"p_sender": string,"p_team_id": string }; Returns: string
                           },
"send_to_teammate":
{ Args: { "p_link_token": string,"p_recipient": string,"p_sender": string,"p_team_id": string }; Returns: string
                           },
"sent_to_me":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"decision_id": string,"kind": string,"project": string,"question": string,"send_id": string,"sender_name": string,"session_id": string,"team_name": string,"token": string
            }[]
                           },
"session_last_seen":
{ Args: { "p_session_id": string }; Returns: string
                           },
"set_member_role":
{ Args: { "p_role": string,"p_team_id": string,"p_user_id": string }; Returns: undefined
                           },
"set_notification_settings":
{ Args: { "p_briefs_to_me": boolean,"p_briefs_to_team": boolean,"p_invites": boolean,"p_sessions_to_me": boolean,"p_sessions_to_team": boolean }; Returns: {
              "briefs_to_me": boolean,
"briefs_to_team": boolean,
"invites": boolean,
"sessions_to_me": boolean,
"sessions_to_team": boolean,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "notification_settings"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_plugin_settings":
{ Args: { "p_ask_every_brief": boolean,"p_files_off": boolean,"p_gated_default": boolean,"p_gated_extra": (string)[],"p_wake_off": boolean }; Returns: {
              "ask_every_brief": boolean,
"files_off": boolean,
"gated_default": boolean,
"gated_extra": (string)[],
"updated_at": string,
"user_id": string,
"wake_off": boolean
            }
                          SetofOptions: {
        from: "*"
        to: "plugin_settings"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_profile_name":
{ Args: { "p_name": string }; Returns: {
              "created_at": string,
"display_name": string,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "profiles"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_viewer_permissions":
{ Args: { "p_answer_prompts": boolean,"p_answer_questions": boolean,"p_send_notes": boolean }; Returns: {
              "answer_prompts": boolean,
"answer_questions": boolean,
"send_notes": boolean,
"updated_at": string,
"user_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "viewer_permissions"
        isOneToOne: true
        isSetofReturn: false
      } },
"start_device_link":
{ Args: { "p_key_hash": string,"p_platform"?: string }; Returns: {
              "code": string,"expires_at": string,"token": string
            }[]
                           },
"start_sharing":
{ Args: { "p_claude_session_id": string,"p_host_user"?: string,"p_project"?: string,"p_skills"?: Json }; Returns: {
              "reused": boolean,"session_id": string,"token": string
            }[]
                           },
"stop_sharing":
{ Args: { "p_claude_session_id": string,"p_idle"?: boolean }; Returns: number
                           },
"sync_viewer_permissions":
{ Args: { "p_session_id": string }; Returns: undefined
                           },
"team_invitations_for":
{ Args: { "p_team_id": string }; Returns: {
              "created_at": string,"email": string,"expires_at": string,"invitation_id": string,"invited_by_name": string,"role": string
            }[]
                           },
"team_invite":
{ Args: { "p_team_id": string }; Returns: string
                           },
"team_invite_info":
{ Args: { "p_token": string }; Returns: {
              "already_member": boolean,"member_count": number,"owner_name": string,"team_id": string,"team_name": string
            }[]
                           },
"team_sends_for":
{ Args: { "p_team_id": string }; Returns: {
              "created_at": string,"kind": string,"project": string,"question": string,"send_id": string,"sender_name": string,"token": string
            }[]
                           },
"valid_hunks":
{ Args: { "p_hunks": Json }; Returns: boolean
                           },
"valid_options":
{ Args: { "p_options": Json }; Returns: boolean
                           },
"valid_skills":
{ Args: { "p_skills": Json }; Returns: boolean
                           },
"viewer_may":
{ Args: { "p_action": string,"p_session_id": string }; Returns: boolean
                           },
"viewer_name":
{ Args: { "p_session_id": string }; Returns: string
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
