// Convierte el cuerpo de la petición en los parámetros del contenedor.
const STRATEGIES = ['MANUAL', 'SS_PERFORMANCE'];

function isPublicHttpUrl(value) {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function buildReelRequest(body = {}, hasFile = false) {
  const errors = [];
  const { videoUrl, caption, coverUrl, thumbOffset, locationId, audioName } = body;
  const graduationStrategy = body.graduationStrategy || 'MANUAL';
  const publish = body.publish ?? true;

  if (!STRATEGIES.includes(graduationStrategy)) {
    errors.push(`graduationStrategy debe ser ${STRATEGIES.join(' o ')}`);
  }
  if (hasFile && videoUrl) errors.push('Envía videoUrl o un archivo, no ambos');
  if (!hasFile && !videoUrl) errors.push('Falta videoUrl (o el archivo videoFile)');
  if (videoUrl && !isPublicHttpUrl(videoUrl)) errors.push('videoUrl debe ser una URL http(s)');
  if (coverUrl && !isPublicHttpUrl(coverUrl)) errors.push('coverUrl debe ser una URL http(s)');
  for (const [name, value] of Object.entries({ caption, locationId, audioName })) {
    if (value !== undefined && typeof value !== 'string') errors.push(`${name} debe ser texto`);
  }
  if (typeof caption === 'string' && caption.length > 2200) errors.push('caption admite máximo 2200 caracteres');
  const offset = thumbOffset === undefined || thumbOffset === '' ? undefined : Number(thumbOffset);
  if (offset !== undefined && !(Number.isInteger(offset) && offset >= 0)) {
    errors.push('thumbOffset debe ser un entero en milisegundos');
  }
  if (![true, false, 'true', 'false'].includes(publish)) errors.push('publish debe ser true o false');

  const params = {
    media_type: 'REELS',
    trial_params: { graduation_strategy: graduationStrategy },
    ...(hasFile ? { upload_type: 'resumable' } : { video_url: videoUrl }),
    ...(caption && { caption }),
    ...(coverUrl && { cover_url: coverUrl }),
    ...(offset !== undefined && { thumb_offset: offset }),
    ...(locationId && { location_id: locationId }),
    ...(audioName && { audio_name: audioName }),
  };
  return { errors, params, autoPublish: publish === true || publish === 'true' };
}

module.exports = { buildReelRequest };
