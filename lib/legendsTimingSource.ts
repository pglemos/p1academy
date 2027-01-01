export function getLegendsTimingSource() {
  const sourceCandidates = [
    process.env.LEGENDS_TIMING_LIVE_URL,
    process.env.LEGENDS_LIVE_URL,
    process.env.LEGENDS_LAPTIME_LIVE_URL,
  ];
  const configuredValue = sourceCandidates.find((value) => value?.trim())?.trim();
  const sourceUrl = normalizeAllowedSourceUrl(configuredValue);
  if (sourceUrl) return { url: sourceUrl };

  const invalid = Boolean(configuredValue) || sourceCandidates.some((value) => value && !value.trim());
  return {
    invalid,
    message: invalid
      ? "Fonte de cronometragem ao vivo com configuração inválida."
      : "Fonte de cronometragem ao vivo ainda não configurada.",
  };
}

function normalizeAllowedSourceUrl(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  try {
    const url = new URL(value);
    if (url.origin !== "https://livetime.azurewebsites.net" || url.username || url.password) {
      return null;
    }

    if (url.searchParams.getAll("uid").includes("58856059-c4fd-4626-aea7-42aefc048eec")) {
      return null;
    }

    return url.toString();
  } catch {
    return null;
  }
}
