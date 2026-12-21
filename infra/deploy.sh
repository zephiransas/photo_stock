#!/usr/bin/env bash
# CloudFormation の 2 つのスタックをデプロイする。
#   1. 証明書(us-east-1)     … CloudFront の証明書は us-east-1 にしか置けない
#   2. 本体(ap-northeast-1)  … S3、CloudFront、Route53、IAM
#
# 使い方:
#   infra/deploy.sh                        # 変更内容を表示して確認してから反映
#   FLY_APP_HOSTNAME=photo-zephiransas.fly.dev infra/deploy.sh   # サイトの CNAME も作る
#
# 環境変数(省略時は既定値):
#   AWS_PROFILE       zephiransas
#   ZONE_NAME         zephiransas.com
#   IMAGE_DOMAIN      img.photo.zephiransas.com
#   STACK_PREFIX      photo-zephiransas
#   FLY_APP_HOSTNAME  (空)fly.io のアプリのホスト名。省略時は前回の値を引き継ぐ
set -euo pipefail

export AWS_PROFILE="${AWS_PROFILE:-zephiransas}"
ZONE_NAME="${ZONE_NAME:-zephiransas.com}"
IMAGE_DOMAIN="${IMAGE_DOMAIN:-img.photo.zephiransas.com}"
STACK_PREFIX="${STACK_PREFIX:-photo-zephiransas}"
FLY_APP_HOSTNAME="${FLY_APP_HOSTNAME:-}"
MAIN_REGION=ap-northeast-1
CERT_REGION=us-east-1
DIR="$(cd "$(dirname "$0")" && pwd)"

if ! ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)"; then
  echo "AWS の認証情報を取得できません。SSO の場合は先に aws sso login --profile ${AWS_PROFILE} を実行してください" >&2
  exit 1
fi
echo "AWS アカウント: ${ACCOUNT_ID}(プロファイル ${AWS_PROFILE})"

ZONE_ID="$(aws route53 list-hosted-zones-by-name --dns-name "${ZONE_NAME}." \
  --query "HostedZones[?Name=='${ZONE_NAME}.' && Config.PrivateZone==\`false\`].Id | [0]" --output text)"
ZONE_ID="${ZONE_ID##*/}"
if [[ -z "${ZONE_ID}" || "${ZONE_ID}" == "None" ]]; then
  echo "Route53 にホストゾーン ${ZONE_NAME} が見つかりません" >&2
  exit 1
fi
echo "ホストゾーン: ${ZONE_NAME}(${ZONE_ID})"

# deploy <region> <stack> <template> [parameters...]
# 変更セットを作って内容を表示し、確認してから実行する
deploy() {
  local region="$1" stack="$2" template="$3"
  shift 3
  echo
  echo "== ${stack}(${region})"

  local output change_set
  output="$(aws cloudformation deploy \
    --region "${region}" \
    --stack-name "${stack}" \
    --template-file "${template}" \
    --capabilities CAPABILITY_NAMED_IAM \
    --tags Project=photo-zephiransas \
    --no-execute-changeset \
    --no-fail-on-empty-changeset \
    --parameter-overrides "$@")"
  change_set="$(grep -oE 'arn:aws:cloudformation:[^ ]+:changeSet/[^ ]+' <<<"${output}" | head -1 || true)"
  if [[ -z "${change_set}" ]]; then
    echo "変更はありません"
    return
  fi

  aws cloudformation describe-change-set --region "${region}" --change-set-name "${change_set}" \
    --query "Changes[].ResourceChange.{Action:Action,LogicalId:LogicalResourceId,Type:ResourceType,Replacement:Replacement}" \
    --output table
  read -r -p "この変更を反映しますか? [y/N] " answer
  if [[ "${answer}" != "y" ]]; then
    aws cloudformation delete-change-set --region "${region}" --change-set-name "${change_set}"
    echo "中止しました"
    exit 1
  fi

  # 新規作成(REVIEW_IN_PROGRESS)か更新かで待ち方が違う
  local status
  status="$(aws cloudformation describe-stacks --region "${region}" --stack-name "${stack}" \
    --query "Stacks[0].StackStatus" --output text)"
  aws cloudformation execute-change-set --region "${region}" --change-set-name "${change_set}"
  echo "反映中…(証明書の DNS 検証や CloudFront の作成には数分〜十数分かかります)"
  if [[ "${status}" == "REVIEW_IN_PROGRESS" ]]; then
    aws cloudformation wait stack-create-complete --region "${region}" --stack-name "${stack}"
  else
    aws cloudformation wait stack-update-complete --region "${region}" --stack-name "${stack}"
  fi
  echo "完了"
}

deploy "${CERT_REGION}" "${STACK_PREFIX}-certificate" "${DIR}/certificate.yaml" \
  "ImageDomainName=${IMAGE_DOMAIN}" "HostedZoneId=${ZONE_ID}"

CERT_ARN="$(aws cloudformation describe-stacks --region "${CERT_REGION}" --stack-name "${STACK_PREFIX}-certificate" \
  --query "Stacks[0].Outputs[?OutputKey=='CertificateArn'].OutputValue" --output text)"

MAIN_PARAMS=("ImageDomainName=${IMAGE_DOMAIN}" "CertificateArn=${CERT_ARN}" "HostedZoneId=${ZONE_ID}")
# 指定しなかったときは前回の値を引き継ぐ(空で上書きするとサイトの CNAME が消えてしまうため)
if [[ -n "${FLY_APP_HOSTNAME}" ]]; then
  MAIN_PARAMS+=("FlyAppHostname=${FLY_APP_HOSTNAME}")
fi
deploy "${MAIN_REGION}" "${STACK_PREFIX}" "${DIR}/photo-stack.yaml" "${MAIN_PARAMS[@]}"

echo
aws cloudformation describe-stacks --region "${MAIN_REGION}" --stack-name "${STACK_PREFIX}" \
  --query "Stacks[0].Outputs[].{Key:OutputKey,Value:OutputValue}" --output table
