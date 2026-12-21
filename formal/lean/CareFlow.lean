import Std

namespace CareFlow

-- EVT-003. Track the IDs of stored effects, including retries of older IDs.
def deliver (inbox : List String) (eventId : String) : List String :=
  if eventId ∈ inbox then inbox else eventId :: inbox

def Unique : List String → Prop
  | [] => True
  | x :: xs => x ∉ xs ∧ Unique xs

theorem inbox_unique (attempts : List String) :
    Unique (attempts.foldl deliver []) := by
  have run (inbox : List String) (h : Unique inbox) :
      Unique (attempts.foldl deliver inbox) := by
    induction attempts generalizing inbox with
    | nil => exact h
    | cons id _ ih =>
      rw [List.foldl_cons]
      apply ih
      unfold deliver
      split
      · exact h
      · exact ⟨by assumption, h⟩
  exact run [] True.intro

theorem inbox_members (attempts : List String) (id : String) :
    id ∈ attempts.foldl deliver [] ↔ id ∈ attempts := by
  have run (inbox : List String) :
      id ∈ attempts.foldl deliver inbox ↔ id ∈ inbox ∨ id ∈ attempts := by
    induction attempts generalizing inbox with
    | nil => simp
    | cons next tail ih =>
      rw [List.foldl_cons, ih, List.mem_cons]
      unfold deliver
      split
      · by_cases same : id = next
        · subst id
          simp_all
        · simp [same]
      · simp only [List.mem_cons, or_assoc, or_left_comm]
  simpa using run []

-- EVT-001. A failed transition stays failed. The split point can be anywhere
-- in the stream. The same deterministic step is used on both sides.
def replay {S E : Type} (step : S → E → Option S) (state : Option S) : List E → Option S
  | [] => state
  | e :: es => replay step (state.bind (fun s => step s e)) es

theorem replay_append {S E : Type} (step : S → E → Option S) (start : Option S)
    (past future : List E) :
    replay step start (past ++ future) = replay step (replay step start past) future := by
  induction past generalizing start with
  | nil => rfl
  | cons e _ ih => exact ih (start.bind (fun s => step s e))

-- Simulated invoices admit one full payment and one full refund.
-- Rejected requests preserve state. Totals are observations of accepted actions.
inductive Status where
  | pending | paid | refunded

inductive Request where
  | pay | refund

structure Invoice where
  status : Status
  collected : Nat
  returned : Nat

def change (amount : Nat) (s : Invoice) (r : Request) : Invoice :=
  match s.status, r with
  | .pending, .pay => {s with status := .paid, collected := s.collected + amount}
  | .paid, .refund => {s with status := .refunded, returned := s.returned + amount}
  | _, _ => s

def held (amount : Nat) : Status → Nat
  | .paid => amount
  | _ => 0

def Balanced (amount : Nat) (s : Invoice) : Prop :=
  s.collected = s.returned + held amount s.status

theorem preserves_balance (amount : Nat) (s : Invoice) (r : Request)
    (h : Balanced amount s) : Balanced amount (change amount s r) := by
  cases s with
  | mk status collected returned =>
    cases status <;> cases r <;> simp [Balanced, change, held] at h ⊢ <;> omega

def invoice (amount : Nat) (requests : List Request) : Invoice :=
  requests.foldl (change amount) ⟨.pending, 0, 0⟩

theorem conservation (amount : Nat) (requests : List Request) :
    Balanced amount (invoice amount requests) := by
  have run (s : Invoice) (h : Balanced amount s) :
      Balanced amount (requests.foldl (change amount) s) := by
    induction requests generalizing s with
    | nil => exact h
    | cons r _ ih => exact ih _ (preserves_balance amount s r h)
  exact run _ rfl

theorem refund_bound (amount : Nat) (requests : List Request) :
    (invoice amount requests).returned ≤ (invoice amount requests).collected := by
  have h := conservation amount requests
  unfold Balanced at h
  omega

-- IAM-002. Model access to one chart after authentication.
inductive Role where
  | patient | practitioner | receptionist | admin

def chartRead (role : Role) (site chartSite actor patient doctor : String) : Bool :=
  site == chartSite && match role with
    | .patient => actor == patient
    | .practitioner => actor == doctor
    | _ => false

theorem chart_policy (role : Role) (site chartSite actor patient doctor : String) :
    chartRead role site chartSite actor patient doctor = true ↔
    site = chartSite ∧ ((role = .patient ∧ actor = patient) ∨
                       (role = .practitioner ∧ actor = doctor)) := by
  cases role <;> simp [chartRead]

end CareFlow
