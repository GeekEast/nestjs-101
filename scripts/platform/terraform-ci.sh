#!/usr/bin/env bash
# Never emit Terraform output, addresses, inputs or state into public logs.
set -euo pipefail
umask 077
[[ $GITHUB_REF == refs/heads/main && $AWS_REGION == ap-southeast-2 ]]
[[ $TF_VAR_account_id =~ ^[0-9]{12}$ && $TF_VAR_admin_cidr == */32 ]]
[[ $GITHUB_RUN_ID =~ ^[0-9]+$ && $GITHUB_SHA =~ ^[a-f0-9]{40}$ ]]
bucket="careflow-state-$TF_VAR_account_id-$AWS_REGION"
prefix="reviews/$GITHUB_RUN_ID"
image=hashicorp/terraform:1.14.6@sha256:47767069b0be3969e5dfaf1c5b01030ce4510002dec43b68380ba7c0799c7f31
work=$(mktemp -d)
trap 'rm -f "$work/plan" "$work/summary" "$work/log" "$work/review" && rmdir "$work"' EXIT
tf() {
  docker run --rm --user "$(id -u):$(id -g)" \
    -e AWS_REGION -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_SESSION_TOKEN \
    -e TF_VAR_account_id -e TF_VAR_admin_cidr -e TF_VAR_github_subject \
    -e TF_IN_AUTOMATION=1 -e TF_INPUT=0 -e CHECKPOINT_DISABLE=1 \
    -v "$PWD/infra:/lab" -v "$work:/private" -w /lab/environments/dev "$image" "$@"
}
private_object() {
  aws s3api "$@" --bucket "$bucket" --expected-bucket-owner "$TF_VAR_account_id" >>"$work/log" 2>&1
}
tf init -reconfigure -lockfile=readonly "-backend-config=bucket=$bucket" \
  "-backend-config=allowed_account_ids=[\"$TF_VAR_account_id\"]" >"$work/log" 2>&1 || {
  echo "::error::Dev backend initialization failed. Check the role, bucket and lock permissions."
  exit 1
}
case "$1" in
  plan)
    rc=0
    tf plan -no-color -lock-timeout=60s -detailed-exitcode -out=/private/plan >"$work/log" 2>&1 || rc=$?
    if [[ $rc == 0 ]]; then
      echo 'Dev is up to date. No apply needed.' >> "$GITHUB_STEP_SUMMARY"
      exit 0
    fi
    if [[ $rc != 2 ]]; then
      grep -Eo '(AccessDeniedException|AccessDenied|UnauthorizedOperation|[A-Za-z0-9-]+:[A-Z][a-zA-Z]+)' "$work/log" | sort -u | head -20 || true
      echo "::error::Dev plan failed. Inspect the AWS audit trail and backend lock."
      exit 1
    fi
    tf show -json /private/plan 2>>"$work/log" | jq -e '
      [.resource_changes[] | select(.mode=="managed" and .change.actions!=["no-op"])] |
      group_by(.type, .change.actions) | map({type: .[0].type, actions: .[0].change.actions, count: length})
    ' > "$work/summary"
    tf show -no-color /private/plan > "$work/review" 2>>"$work/log"
    private_object put-object --body "$work/review" --key "$prefix/review.txt" --server-side-encryption AES256
    {
      echo "Dev $GITHUB_SHA. Review reviews/$GITHUB_RUN_ID/review.txt in the private state bucket."
      echo '~~~json'
      cat "$work/summary"
      echo '~~~'
    } >> "$GITHUB_STEP_SUMMARY"
    if [[ $OPERATION == apply ]]; then
      jq -e 'length > 0 and all(.[]; .actions==["update"] and
          (.type | IN("aws_eks_cluster","aws_db_instance","aws_sqs_queue","aws_ecr_repository")))' "$work/summary" >/dev/null || {
        echo "::error::Only in-place Dev service updates are delegated. Review infrastructure lifecycle and IAM changes separately."
        exit 1
      }
      private_object put-object --body "$work/plan" --key "$prefix/plan" --server-side-encryption AES256
      echo "digest=$(sha256sum "$work/plan" | cut -d' ' -f1)" >> "$GITHUB_OUTPUT"
    fi
    ;;
  apply)
    [[ $PLAN_SHA256 =~ ^[a-f0-9]{64}$ ]]
    private_object get-object --key "$prefix/plan" "$work/plan"
    echo "$PLAN_SHA256  $work/plan" | sha256sum -c --status
    tf show -json /private/plan 2>>"$work/log" | jq -e '
      (.timestamp | fromdateiso8601) as $t | now - $t < 3600 and now >= $t
    ' >/dev/null
    tf apply -no-color -lock-timeout=60s /private/plan >"$work/log" 2>&1 || {
      echo "::error::Apply failed. Check state and CloudTrail before planning again."
      exit 1
    }
    echo "Applied the approved Dev plan for $GITHUB_SHA." >> "$GITHUB_STEP_SUMMARY"
    ;;
  *) exit 2 ;;
esac
