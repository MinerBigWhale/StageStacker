const multer = require('multer');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { randomUUID } = require('crypto');
const { resolveInsideDirectory } = require('./safe-path');


class StackManager {

  static getUploadMiddleware(extractDir) {
    const maxFileSize = 100 * 1024 * 1024;
    const maxStorageSize = 1024 * 1024 * 1024;
    const allowedExtensions = new Set([
      '.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac',
      '.mp4', '.mov', '.webm', '.mkv', '.avi',
      '.jpg', '.jpeg', '.png', '.gif', '.webp'
    ]);
    let reservedBytes = 0;
    const getStoredSize = (directory) => {
      if (!fs.existsSync(directory)) return 0;
      return fs.readdirSync(directory, { withFileTypes: true }).reduce((total, entry) => {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) return total + getStoredSize(entryPath);
        if (entry.isFile()) return total + fs.statSync(entryPath).size;
        return total;
      }, 0);
    };

    const storage = multer.diskStorage({
      destination: (req, file, cb) => cb(null, extractDir),
      filename: (req, file, cb) => {
        const filename = file.originalname;
        if (
          typeof filename !== 'string' ||
          !filename.trim() ||
          filename.trim() !== filename ||
          filename.length > 255 ||
          filename === '.' ||
          filename === '..' ||
          /[<>:"/\\|?*\u0000-\u001f]/.test(filename) ||
          /[. ]$/.test(filename) ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:[ .]|$)/i.test(filename) ||
          filename.toLowerCase() === 'show.json' ||
          fs.existsSync(path.join(extractDir, filename))
        ) {
          return cb(new Error('Invalid or already-used media filename.'));
        }
        cb(null, filename);
      }
    });
    return (req, res, next) => {
      let availableBytes;
      try {
        availableBytes = maxStorageSize - getStoredSize(extractDir) - reservedBytes;
      } catch (error) {
        return next(error);
      }
      if (availableBytes <= 0) {
        return next(new Error('Upload storage quota exceeded.'));
      }

      const reservation = Math.min(maxFileSize, availableBytes);
      reservedBytes += reservation;
      const upload = multer({
        storage,
        limits: { files: 1, fileSize: reservation },
        fileFilter: (uploadReq, file, cb) => {
          if (!allowedExtensions.has(path.extname(file.originalname).toLowerCase())) {
            return cb(new Error('Unsupported media file type.'));
          }
          cb(null, true);
        }
      }).single('file');

      upload(req, res, (error) => {
        reservedBytes -= reservation;
        next(error);
      });
    };
  }

  static async extractStack(stackPath, extractDir) {
    const zip = new AdmZip(stackPath);
    zip.extractAllTo(extractDir, true);

    const showJsonPath = path.join(extractDir, 'show.json');
    if (!fs.existsSync(showJsonPath)) {
      throw new Error('Invalid .stack archive: show.json missing.');
    }

    const showConfig = JSON.parse(fs.readFileSync(showJsonPath, 'utf8'));
    return {
      showConfig,
      mediaRoot: extractDir,
      extractRoot: extractDir,
    };
  }

  static async packageStack(showConfig, mediaFiles, destPath) {
    const zip = new AdmZip();
    zip.addFile('show.json', Buffer.from(JSON.stringify(showConfig, null, 2), 'utf8'));

    mediaFiles.forEach((sourcePath) => {
      if (!fs.existsSync(sourcePath)) {
        throw new Error(`Media file not found: ${sourcePath}`);
      }
      zip.addLocalFile(sourcePath, null, path.basename(sourcePath));
    });

    zip.writeZip(destPath);
    return destPath;
  }

  static resolveMediaPath(extractRoot, filename) {
    return resolveInsideDirectory(extractRoot, filename);
  }

  static async createNewStack(name = 'New Stage Stacker Show', extractDir) {
    const showConfig = {
      id: `show-${randomUUID().split('-').slice(0, 2).join('-')}`,
      name: name,
      version: '1.0.0',
      created: new Date().toISOString(),
      modified: new Date().toISOString(),
      cues: []
    };

    return {
      showConfig,
      cues: [],
      mediaRoot: extractDir ,
      extractRoot: extractDir ,
    };
  }
  
  static async saveShowToTemp(loadedStack, extractDir){
    const showConfig = { 
      id: loadedStack.showConfig.id || `show-${randomUUID().split('-').slice(0, 2).join('-')}`,
      name: loadedStack.showConfig.name,
      filename: loadedStack.showConfig.filename,
      version: loadedStack.showConfig.version,
      created: loadedStack.showConfig.created,
      modified: new Date().toISOString(),
      cues: loadedStack.cues.map(cue => cue.serialize()) 
    };
    
    fs.writeFileSync(path.join(extractDir, 'show.json'), JSON.stringify(showConfig, null, 2), 'utf8');

  }

  static async saveShowToStack(loadedStack, destPath) {
    // Collect all media files referenced by cues
    const mediaFiles = new Set();

    for (const cue of loadedStack.cues) {
      if (cue.file) {
        // Resolve the full path to the media file
        const mediaPath = cue.resolveMediaAsset ? cue.resolveMediaAsset(cue.file) : cue.file;
        if (fs.existsSync(mediaPath)) {
          mediaFiles.add(mediaPath);
        }
      }
    };

    const showConfig = { 
      id: loadedStack.showConfig.id || `show-${randomUUID().split('-').slice(0, 2).join('-')}`,
      name: loadedStack.showConfig.name,
      filename: path.basename(destPath),
      version: loadedStack.showConfig.version,
      created: loadedStack.showConfig.created,
      modified: new Date().toISOString(),
      cues: loadedStack.cues.map(cue => cue.serialize()) 
    };
    await this.packageStack(showConfig, Array.from(mediaFiles), destPath);
    return destPath;
  }
   
  static async deleteStack(stackPath) {
    try {
      const stat = await fs.promises.lstat(stackPath);
      if (!stat.isFile()) {
        throw new Error('Stack path is not a regular file.');
      }
      await fs.promises.unlink(stackPath);
      console.log(`Stack deleted: ${stackPath}`);
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }

  static loadShowFromTemp(extractDir ) {
    try{
      const showJsonPath = path.join(extractDir, 'show.json');
      if (!fs.existsSync(showJsonPath)) {
        throw new Error("Can't load last: show.json missing.");
      }

      const showConfig = JSON.parse(fs.readFileSync(showJsonPath, 'utf8'));

      const cues = showConfig.cues.map(cueData => {
        const CueClass = this.getCueClass(cueData.type);
        if (!CueClass) {
          throw new Error(`Unknown cue type: ${cueData.type}`);
        }

        const cue = new CueClass(cueData);
        cue.setStackContext({ mediaRoot: extractDir, showRoot: extractDir });
        return cue;
      });

      return {
        showConfig,
        cues,
        mediaRoot: extractDir ,
        extractRoot: extractDir ,
      };
    } catch (err) {
      console.warn("error loading last show: " + err);
      return null;
    }
  }

  static async loadShowFromStack(stackPath, extractDir) {
    const { showConfig, mediaRoot, extractRoot } = await this.extractStack(stackPath, extractDir);
    showConfig.filename = path.basename(stackPath);

    // Reconstruct cues from show config
    const cues = showConfig.cues.map(cueData => {
      const CueClass = this.getCueClass(cueData.type);
      if (!CueClass) {
        throw new Error(`Unknown cue type: ${cueData.type}`);
      }

      const cue = new CueClass(cueData);
      cue.setStackContext({ mediaRoot, showRoot: extractRoot });
      return cue;
    });

    return {
      showConfig,
      cues,
      mediaRoot,
      extractRoot,
    };
  }

  static addCue(loadedStack, type, extractDir) {
    if (!loadedStack || !Array.isArray(loadedStack.cues)) {
      throw new Error('No stack is loaded.');
    }
    if (!Object.prototype.hasOwnProperty.call(this.cueClasses, type)) {
      throw new Error(`Unknown cue type: ${type}`);
    }

    const CueClass = this.cueClasses[type];
    
    const newCue = new CueClass({
      type: type,
      name: `New ${type} Cue`,
      triggerType: 'manually',
      delay: 0,
    });
    newCue.setStackContext({ mediaRoot: extractDir, showRoot: extractDir });
      
    loadedStack.cues.push(newCue);
    return newCue;
  }

  static moveCue(loadedStack, fromIndex, toIndex) {
    if (
      !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) ||
      fromIndex < 0 ||
      fromIndex >= loadedStack.cues.length ||
      toIndex < 0 ||
      toIndex >= loadedStack.cues.length
    ) return false;
    const [removed] = loadedStack.cues.splice(fromIndex, 1);
    loadedStack.cues.splice(toIndex, 0, removed);
    return true;
  }

  static deleteCue(loadedStack, cueId) {
    const cueIndex = loadedStack.cues.findIndex(cue => cue.id === cueId);
    if (cueIndex === -1) return null;
    return loadedStack.cues.splice(cueIndex, 1)[0];
  }

  static getCueClass(type) {
    // This will be set by the main application
    if (!this.cueClasses) {
      throw new Error('Cue classes not registered. Call registerCueClasses() first.');
    }
    if (!Object.prototype.hasOwnProperty.call(this.cueClasses, type)) return undefined;
    return this.cueClasses[type];
  }

  static registerCueClasses(classes) {
    this.cueClasses = classes;
  }
}

module.exports = StackManager;
