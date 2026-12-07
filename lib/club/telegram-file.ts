const TELEGRAM_API = 'https://api.telegram.org';

export type TelegramFileDownloadDeps = {
  fetch?: typeof fetch;
  token?: string;
  maxBytes: number;
};

export type TelegramFileErrorCode =
  | 'NO_TOKEN'
  | 'GET_FILE_FAILED'
  | 'INVALID_GET_FILE'
  | 'TOO_LARGE'
  | 'DOWNLOAD_FAILED';

// Typed failures let the voice and GPX callers keep their own French wording.
export class TelegramFileError extends Error {
  constructor(
    public code: TelegramFileErrorCode,
    message: string,
    public details: { status?: number; fileSize?: number } = {},
  ) {
    super(message);
    this.name = 'TelegramFileError';
  }
}

type TelegramGetFileResult = {
  ok?: boolean;
  result?: {
    file_path?: string;
    file_size?: number;
  };
};

// Downloads a Bot API file (voice note, document) through getFile, with a byte
// cap checked both on the declared size and on the received bytes. The token is
// only ever placed in the Bot API URL: never log it or an error that embeds it.
export async function downloadTelegramFile(
  fileId: string,
  deps: TelegramFileDownloadDeps,
): Promise<Uint8Array> {
  const token = deps.token ?? process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new TelegramFileError('NO_TOKEN', 'TELEGRAM_BOT_TOKEN est absent.');
  }

  const fetchFn = deps.fetch ?? fetch;

  const fileResponse = await fetchFn(
    `${TELEGRAM_API}/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
  );
  if (!fileResponse.ok) {
    throw new TelegramFileError(
      'GET_FILE_FAILED',
      `getFile a échoué (HTTP ${fileResponse.status}).`,
      { status: fileResponse.status },
    );
  }

  const payload = (await fileResponse.json()) as TelegramGetFileResult;
  const filePath = payload.result?.file_path;
  if (!payload.ok || !filePath) {
    throw new TelegramFileError('INVALID_GET_FILE', 'Réponse getFile invalide.');
  }

  const declaredSize = payload.result?.file_size;
  if (declaredSize !== undefined && declaredSize > deps.maxBytes) {
    throw new TelegramFileError(
      'TOO_LARGE',
      `Fichier trop volumineux (${declaredSize} octets, maximum ${deps.maxBytes}).`,
      { fileSize: declaredSize },
    );
  }

  const downloadResponse = await fetchFn(`${TELEGRAM_API}/file/bot${token}/${filePath}`);
  if (!downloadResponse.ok) {
    throw new TelegramFileError(
      'DOWNLOAD_FAILED',
      `Téléchargement échoué (HTTP ${downloadResponse.status}).`,
      { status: downloadResponse.status },
    );
  }

  const bytes = new Uint8Array(await downloadResponse.arrayBuffer());
  if (bytes.byteLength > deps.maxBytes) {
    throw new TelegramFileError(
      'TOO_LARGE',
      `Fichier trop volumineux (${bytes.byteLength} octets, maximum ${deps.maxBytes}).`,
      { fileSize: bytes.byteLength },
    );
  }

  return bytes;
}
