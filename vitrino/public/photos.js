// Réduit une photo dans le navigateur avant l'envoi (rapide en 4G, moins lourd à stocker).
window.shrinkPhoto = function (file, max = 1200) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => reject(new Error('Cette image ne peut pas être lue.'));
    img.src = URL.createObjectURL(file);
  });
};
