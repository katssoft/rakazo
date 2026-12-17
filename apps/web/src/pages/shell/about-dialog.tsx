import { useLingui } from "@lingui/react/macro";
import { Dialog, DialogContent, DialogTitle } from "@rakazo/ui-web";
import { CopyButton } from "../../components/CopyButton";
import { CLIENT_BUILD } from "../../lib/platform/client-build";

export const APP_NAME = "AMD Bot";
export const APP_VERSION = "1.0.3";
const COMPANY = "Midas AI Labs";

export function buildDate(build: string): Date | null {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(build);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match.map(Number);
  return new Date(Date.UTC(y!, mo! - 1, d!, h!, mi!, s!));
}

export function AboutDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const built = buildDate(CLIENT_BUILD);
  const builtLabel = built
    ? i18n.date(built, { month: "short", day: "numeric", year: "numeric" })
    : null;
  const versionInfo = [
    `${APP_NAME} ${APP_VERSION}`,
    CLIENT_BUILD ? `Build ${CLIENT_BUILD}` : null,
    typeof navigator === "undefined" ? null : navigator.userAgent,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="justify-items-center gap-0 rounded-3xl px-8 pt-10 pb-6 text-center sm:max-w-xs"
        data-testid="about-dialog"
      >
        <img src="/icon-192.png" alt="" className="size-[72px] rounded-[18px] shadow-sm" />
        <DialogTitle className="mt-4 text-2xl font-normal">{APP_NAME}</DialogTitle>
        <p className="mt-3 text-body-sm text-muted-foreground">{t`Version ${APP_VERSION}`}</p>
        {builtLabel ? (
          <p className="text-body-sm text-muted-foreground">{t`Built ${builtLabel}`}</p>
        ) : null}
        <p className="mt-4 text-label text-muted-foreground">
          {t`Copyright © ${new Date().getFullYear()} ${COMPANY}`}
        </p>
        <CopyButton
          text={versionInfo}
          label={t`Copy version info`}
          variant="secondary"
          size="sm"
          className="mt-5 rounded-full px-4"
        />
        <nav className="mt-6 flex flex-wrap justify-center gap-x-4 gap-y-1 text-label text-muted-foreground">
          <a
            className="hover:text-foreground"
            href="/privacy.html"
            target="_blank"
            rel="noreferrer"
          >
            {t`Privacy Policy`}
          </a>
          <a
            className="hover:text-foreground"
            href="/privacy.html#terms"
            target="_blank"
            rel="noreferrer"
          >
            {t`Terms of Service`}
          </a>
        </nav>
      </DialogContent>
    </Dialog>
  );
}
