const {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
  UploadPartCommand,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const MAX_ZIP_SIZE = 5 * 1024 * 1024 * 1024;
const PART_SIZE = 64 * 1024 * 1024;
let client;

function getB2Config() {
  const endpoint = (process.env.B2_ENDPOINT || "").trim();
  const bucket = (process.env.B2_BUCKET_NAME || "").trim();
  const accessKeyId = (process.env.B2_APPLICATION_KEY_ID || "").trim();
  const secretAccessKey = (process.env.B2_APPLICATION_KEY || "").trim();

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    const error = new Error(
      "ZIP sharing is not configured. Add B2_ENDPOINT, B2_BUCKET_NAME, B2_APPLICATION_KEY_ID, and B2_APPLICATION_KEY to Netlify environment variables, then redeploy."
    );
    error.code = "B2_NOT_CONFIGURED";
    throw error;
  }

  let endpointUrl;
  try {
    endpointUrl = new URL(endpoint);
  } catch {
    throw new Error("B2_ENDPOINT must be the HTTPS S3 endpoint shown in your Backblaze bucket details.");
  }
  if (
    endpointUrl.protocol !== "https:" ||
    !endpointUrl.hostname.endsWith(".backblazeb2.com") ||
    endpointUrl.pathname !== "/" ||
    endpointUrl.search ||
    endpointUrl.hash
  ) {
    throw new Error("B2_ENDPOINT must be the HTTPS S3 endpoint shown in your Backblaze bucket details.");
  }

  if (!client) {
    client = new S3Client({
      region: "us-east-1",
      endpoint: endpointUrl.origin,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  return { client, bucket };
}

function getB2ErrorMessage(error) {
  if (/malformed access key id/i.test(error?.message || "")) {
    return "Backblaze rejected B2_APPLICATION_KEY_ID. Use the keyID from a newly created standard Application Key (not the master key, Bucket ID, or key name), and pair it with that key's matching applicationKey.";
  }
  return error?.message || "Backblaze B2 request failed";
}

function isValidObjectKey(roomId, objectKey) {
  const safeRoomId = String(roomId || "default")
    .trim()
    .slice(0, 32)
    .replace(/[^a-zA-Z0-9-_]/g, "") || "default";
  const escapedRoomId = safeRoomId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `^${escapedRoomId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.zip$`,
    "i"
  ).test(objectKey);
}

function makeObjectKey(roomId) {
  const { randomUUID } = require("crypto");
  return `${roomId}/${randomUUID()}.zip`;
}

function safeDownloadName(fileName) {
  return String(fileName || "shared.zip")
    .replace(/[\r\n"]/g, "_")
    .replace(/[^\x20-\x7e]/g, "_")
    .slice(0, 180);
}

async function createMultipartUpload(objectKey, fileName) {
  const { client: b2, bucket } = getB2Config();
  const result = await b2.send(
    new CreateMultipartUploadCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: "application/zip",
      ContentDisposition: `attachment; filename="${safeDownloadName(fileName)}"`,
    })
  );
  if (!result.UploadId) throw new Error("Backblaze B2 did not return a multipart upload ID");
  return result.UploadId;
}

async function signUploadParts(objectKey, uploadId, parts) {
  const { client: b2, bucket } = getB2Config();
  return Promise.all(
    parts.map(async ({ partNumber, size }) => ({
      partNumber,
      url: await getSignedUrl(
        b2,
        new UploadPartCommand({
          Bucket: bucket,
          Key: objectKey,
          UploadId: uploadId,
          PartNumber: partNumber,
          ContentLength: size,
        }),
        { expiresIn: 24 * 60 * 60, signableHeaders: new Set(["content-length"]) }
      ),
    }))
  );
}

async function completeMultipartUpload(objectKey, uploadId, parts) {
  const { client: b2, bucket } = getB2Config();
  return b2.send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket,
      Key: objectKey,
      UploadId: uploadId,
      MultipartUpload: {
        Parts: parts.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })),
      },
    })
  );
}

async function abortMultipartUpload(objectKey, uploadId) {
  const { client: b2, bucket } = getB2Config();
  return b2.send(
    new AbortMultipartUploadCommand({ Bucket: bucket, Key: objectKey, UploadId: uploadId })
  );
}

async function createDownloadUrl(objectKey, fileName) {
  const { client: b2, bucket } = getB2Config();
  return getSignedUrl(
    b2,
    new GetObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      ResponseContentDisposition: `attachment; filename="${safeDownloadName(fileName)}"`,
      ResponseContentType: "application/zip",
    }),
    { expiresIn: 300 }
  );
}

async function deleteObject(objectKey) {
  const { client: b2, bucket } = getB2Config();
  return b2.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
}

async function getObjectSize(objectKey) {
  const { client: b2, bucket } = getB2Config();
  const result = await b2.send(new HeadObjectCommand({ Bucket: bucket, Key: objectKey }));
  return result.ContentLength;
}

module.exports = {
  MAX_ZIP_SIZE,
  PART_SIZE,
  abortMultipartUpload,
  completeMultipartUpload,
  createDownloadUrl,
  createMultipartUpload,
  deleteObject,
  getObjectSize,
  getB2ErrorMessage,
  isValidObjectKey,
  makeObjectKey,
  signUploadParts,
};
