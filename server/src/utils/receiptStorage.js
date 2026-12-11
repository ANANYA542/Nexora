const fs = require('fs');
const path = require('path');

/**
 * Receipt storage. Multer always writes the upload to local disk first.
 * If S3_BUCKET is set, the file is moved to S3 so every server behind the
 * load balancer can serve it. Otherwise it stays on local disk (dev).
 * The public URL is the same either way: /uploads/receipts/<filename>.
 */
const BUCKET = process.env.S3_BUCKET;
const PREFIX = 'receipts/';
const localDir = path.join(process.cwd(), 'uploads', 'receipts');

let s3 = null;
let S3 = null;
if (BUCKET) {
  S3 = require('@aws-sdk/client-s3');
  // Region and credentials come from the EC2 instance role / AWS_REGION.
  s3 = new S3.S3Client({});
}

const urlFor = (filename) => `/uploads/receipts/${filename}`;

async function saveReceipt(file) {
  if (!file) return null;
  if (s3) {
    await s3.send(new S3.PutObjectCommand({
      Bucket: BUCKET,
      Key: PREFIX + file.filename,
      Body: fs.createReadStream(file.path),
      ContentType: file.mimetype,
    }));
    fs.promises.unlink(file.path).catch(() => {});
  }
  return urlFor(file.filename);
}

async function deleteReceipt(receiptUrl) {
  if (!receiptUrl) return;
  const name = path.basename(receiptUrl);
  try {
    if (s3) {
      await s3.send(new S3.DeleteObjectCommand({ Bucket: BUCKET, Key: PREFIX + name }));
    } else {
      await fs.promises.unlink(path.join(localDir, name));
    }
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('[RECEIPTS] Failed to delete receipt:', err.message);
  }
}

// Express handler for GET /uploads/receipts/:name
async function serveReceipt(req, res, next) {
  const name = path.basename(req.params.name);
  if (!s3) return res.sendFile(path.join(localDir, name), (err) => err && next());
  try {
    const obj = await s3.send(new S3.GetObjectCommand({ Bucket: BUCKET, Key: PREFIX + name }));
    if (obj.ContentType) res.type(obj.ContentType);
    obj.Body.pipe(res);
  } catch (err) {
    if (err.name === 'NoSuchKey') return next();
    next(err);
  }
}

module.exports = { saveReceipt, deleteReceipt, serveReceipt };
