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

function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET_NAME;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !bucket || !accessKeyId || !secretAccessKey) {
    const error = new Error(
      "ZIP sharing is not configured. Add R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY to Netlify environment variables, then redeploy."
    );
    error.code = "R2_NOT_CONFIGURED";
    throw error;
  }

  if (!client) {
    client = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  return { client, bucket };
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
  const { client: r2, bucket } = getR2Config();
  const result = await r2.send(
    new CreateMultipartUploadCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: "application/zip",
      ContentDisposition: `attachment; filename="${safeDownloadName(fileName)}"`,
    })
  );
  if (!result.UploadId) throw new Error("R2 did not return a multipart upload ID");
  return result.UploadId;
}

async function signUploadParts(objectKey, uploadId, parts) {
  const { client: r2, bucket } = getR2Config();
  return Promise.all(
    parts.map(async ({ partNumber, size }) => ({
      partNumber,
      url: await getSignedUrl(
        r2,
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
  const { client: r2, bucket } = getR2Config();
  return r2.send(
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
  const { client: r2, bucket } = getR2Config();
  return r2.send(
    new AbortMultipartUploadCommand({ Bucket: bucket, Key: objectKey, UploadId: uploadId })
  );
}

async function createDownloadUrl(objectKey, fileName) {
  const { client: r2, bucket } = getR2Config();
  return getSignedUrl(
    r2,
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
  const { client: r2, bucket } = getR2Config();
  return r2.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
}

async function getObjectSize(objectKey) {
  const { client: r2, bucket } = getR2Config();
  const result = await r2.send(new HeadObjectCommand({ Bucket: bucket, Key: objectKey }));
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
  isValidObjectKey,
  makeObjectKey,
  signUploadParts,
};
