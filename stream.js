








// Chrome (Puppeteer) se image download karo, aud_haha folder se audio lagao, aur Facebook / YouTube / dono par broadcast karo.
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const puppeteer = require('puppeteer');

const IMAGE_URLS = (process.env.IMAGE_URLS || '').split(',').map(u => u.trim()).filter(Boolean);
const PLATFORM = (process.env.PLATFORM || 'facebook').trim().toLowerCase();
const FB_KEY = (process.env.FACEBOOK_KEY || '').trim();
const YT_KEY = (process.env.YOUTUBE_KEY || '').trim();
const SECONDS_PER_IMAGE = parseInt(process.env.SECONDS_PER_IMAGE, 10) || 5;
const DURATION_HOURS = Math.min(parseFloat(process.env.DURATION_HOURS) || 1, 5.8);
const AUDIO_NUMBER = (process.env.AUDIO_NUMBER || '').trim();

function stop(message) {
    console.error(`[ERROR] ${message}`);
    process.exit(1);
}

// Platform ke hisab se broadcast destinations banata hai
function getTargets() {
    if (!['facebook', 'youtube', 'both'].includes(PLATFORM)) {
        stop(`Platform "${PLATFORM}" ghalat hai. facebook, youtube ya both likhein.`);
    }

    const targets = [];

    if (PLATFORM === 'facebook' || PLATFORM === 'both') {
        if (!FB_KEY) stop('Facebook stream key nahi di.');
        targets.push({ name: 'Facebook', url: `rtmps://live-api-s.facebook.com:443/rtmp/${FB_KEY}` });
    }

    if (PLATFORM === 'youtube' || PLATFORM === 'both') {
        if (!YT_KEY) stop('YouTube stream key nahi di.');
        targets.push({ name: 'YouTube', url: `rtmps://a.rtmps.youtube.com:443/live2/${YT_KEY}` });
    }

    return targets;
}

// aud_haha folder mein number ke hisab se audio file dhoondhta hai (1.mp3, 1.wav, 1.m4a, etc.)
function findAudioFile(num) {
    if (!num || num === '0') return null;

    const folder = path.join(__dirname, 'aud_haha');
    if (!fs.existsSync(folder)) {
        stop('Repo mein "aud_haha" folder nahi mila!');
    }

    const allowedExts = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.wma'];
    const files = fs.readdirSync(folder);

    const matched = files.find(file => {
        const parsed = path.parse(file);
        return parsed.name === num && allowedExts.includes(parsed.ext.toLowerCase());
    });

    if (!matched) {
        stop(`"aud_haha" folder mein number "${num}" ki koi audio file nahi mili! (Available files: ${files.join(', ') || 'None'})`);
    }

    const fullPath = path.join(folder, matched);
    console.log(`[✔] Audio file mil gayi: aud_haha/${matched}`);
    return fullPath;
}

// Chrome ke zariye har image download aur verify karta hai
async function prepareImages() {
    fs.mkdirSync('frames', { recursive: true });
    for (const file of fs.readdirSync('frames')) fs.unlinkSync(`frames/${file}`);

    console.log('[*] Headless Chrome start ho raha hai...');
    const browser = await puppeteer.launch({
        headless: 'new',
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-blink-features=AutomationControlled'
        ]
    });

    let count = 0;

    try {
        const page = await browser.newPage();
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

        for (const url of IMAGE_URLS) {
            try {
                console.log(`[*] Chrome mein URL open ho raha hai: ${url}`);
                let source = 'download.tmp';

                if (/^https?:\/\//i.test(url)) {
                    const response = await page.goto(url, {
                        waitUntil: 'networkidle2',
                        timeout: 60000
                    });

                    if (!response || !response.ok()) {
                        throw new Error(`HTTP Status ${response ? response.status() : 'No Response'}`);
                    }

                    const buffer = await response.buffer();
                    if (!buffer || buffer.length < 1024) {
                        throw new Error('Download hui file bohot chhoti ya corrupt hai');
                    }

                    fs.writeFileSync(source, buffer);
                    console.log(`[+] Chrome ne image download kar li (${(buffer.length / 1024).toFixed(1)} KB)`);
                } else {
                    if (!fs.existsSync(url)) throw new Error('File repo mein nahi mili');
                    source = url;
                }

                const frame = `frames/frame_${String(count + 1).padStart(3, '0')}.png`;
                execFileSync('ffmpeg', [
                    '-y', '-loglevel', 'error', '-i', source,
                    '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,format=rgb24',
                    '-frames:v', '1', frame
                ], { stdio: 'inherit' });

                if (!fs.existsSync(frame) || fs.statSync(frame).size === 0) {
                    throw new Error('Image frame render fail ho gaya');
                }

                console.log(`[✔] Image verify aur ready: ${frame}`);
                count++;
            } catch (error) {
                console.error(`[!] Yeh image fail hui: ${url} -> (${error.message})`);
            }
        }
    } finally {
        await browser.close();
        console.log('[*] Chrome band kar diya gaya.');
    }

    return count;
}

// Audio file ki exact duration (seconds) nikalta hai
function getAudioDuration(audioPath) {
    try {
        const out = execFileSync('ffprobe', [
            '-v', 'error',
            '-show_entries', 'format=duration',
            '-of', 'default=noprint_wrappers=1:nokey=1',
            audioPath
        ], { encoding: 'utf8' }).trim();
        const sec = parseFloat(out);
        return (!isNaN(sec) && sec > 0) ? sec : null;
    } catch {
        return null;
    }
}

// Images ka loop video banata hai (poori audio length ke mutabiq taake audio beech mein cut na ho)
function makeLoopVideo(count, audioPath) {
    console.log('[*] Video tayyar ho rahi hai...');

    // Agar bohot bara number ghalti se dala ho to safe limit (max 3600 sec) par rakhe
    const safeSecPerImg = Math.min(Math.max(SECONDS_PER_IMAGE, 1), 3600);
    const imagesTotalSec = count * safeSecPerImg;

    let targetDuration = imagesTotalSec;
    if (audioPath) {
        const audioDuration = getAudioDuration(audioPath);
        if (audioDuration) {
            console.log(`[+] Audio duration: ${audioDuration.toFixed(2)} seconds`);
            // Video kam az kam poori audio jitni lambi banegi taake audio cut na ho
            targetDuration = Math.max(imagesTotalSec, audioDuration);
        }
    }

    const videoInputArgs = count === 1
        ? ['-loop', '1', '-i', 'frames/frame_001.png']
        : ['-stream_loop', '-1', '-framerate', `1/${safeSecPerImg}`, '-i', 'frames/frame_%03d.png'];

    const audioInputArgs = audioPath
        ? ['-stream_loop', '-1', '-i', audioPath]
        : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'];

    execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        ...videoInputArgs,
        ...audioInputArgs,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-vf', 'fps=30,format=yuv420p',
        '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage',
        // Constant bitrate: still image par bhi YouTube "low bitrate" warning na de
        '-b:v', '2500k', '-minrate', '2500k', '-maxrate', '2500k', '-bufsize', '5000k',
        '-x264-params', 'nal-hrd=cbr', '-g', '60',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
        '-t', String(targetDuration), 'loop.mp4'
    ], { stdio: 'inherit' });
}

const running = new Map(); // platform name -> ffmpeg process
let finished = false;

function stopStreams() {
    console.log('[+] Time poora ho gaya. Broadcast band.');
    finished = true;
    if (running.size === 0) process.exit(0);
    for (const ffmpeg of running.values()) ffmpeg.kill('SIGINT');
    setTimeout(() => {
        for (const ffmpeg of running.values()) ffmpeg.kill('SIGKILL');
        process.exit(0);
    }, 10000);
}

// Har platform ka alag ffmpeg: ek ruk jaye to doosra chalta rehta hai
function startStream(target) {
    if (finished) return;
    console.log(`[*] ${target.name} par broadcast shuru...`);

    const ffmpeg = spawn('ffmpeg', [
        '-loglevel', 'warning',
        '-re', '-stream_loop', '-1', '-i', 'loop.mp4',
        '-c', 'copy',
        '-f', 'flv', target.url
    ], { stdio: 'inherit' });

    running.set(target.name, ffmpeg);

    ffmpeg.on('close', (code) => {
        running.delete(target.name);
        if (finished) {
            if (running.size === 0) process.exit(0);
            return;
        }
        console.log(`[!] ${target.name} stream ruk gayi (code ${code}). 5 second baad dobara...`);
        setTimeout(() => startStream(target), 5000);
    });
}

async function main() {
    const targets = getTargets();
    if (IMAGE_URLS.length === 0) stop('Image URL nahi diya.');

    // Broadcast shuru karne se pehle audio check kar lein
    const audioPath = findAudioFile(AUDIO_NUMBER);

    const count = await prepareImages();
    if (count === 0) stop('Koi bhi image download nahi hui. Broadcast cancel.');
    console.log(`[+] Total ${count} image(s) verified aur ready.`);

    makeLoopVideo(count, audioPath);
    console.log(`[+] Broadcast ${DURATION_HOURS} ghante chalega (${targets.map(t => t.name).join(' + ')}).`);
    targets.forEach(startStream);
    setTimeout(stopStreams, DURATION_HOURS * 3600 * 1000);
}

main();





















// ================= Alhamdullah good , iss me youtube k liyee bey live setup add karty hai ==========================



// // Chrome (Puppeteer) se image download karo, aud_haha folder se audio lagao, aur Facebook Live par broadcast karo.
// const fs = require('fs');
// const path = require('path');
// const { spawn, execFileSync } = require('child_process');
// const puppeteer = require('puppeteer');

// const IMAGE_URLS = (process.env.IMAGE_URLS || '').split(',').map(u => u.trim()).filter(Boolean);
// const FB_KEY = (process.env.FACEBOOK_KEY || '').trim();
// const SECONDS_PER_IMAGE = parseInt(process.env.SECONDS_PER_IMAGE, 10) || 5;
// const DURATION_HOURS = Math.min(parseFloat(process.env.DURATION_HOURS) || 1, 5.8);
// const AUDIO_NUMBER = (process.env.AUDIO_NUMBER || '').trim();

// function stop(message) {
//     console.error(`[ERROR] ${message}`);
//     process.exit(1);
// }

// // aud_haha folder mein number ke hisab se audio file dhoondhta hai (1.mp3, 1.wav, 1.m4a, etc.)
// function findAudioFile(num) {
//     if (!num || num === '0') return null;

//     const folder = path.join(__dirname, 'aud_haha');
//     if (!fs.existsSync(folder)) {
//         stop('Repo mein "aud_haha" folder nahi mila!');
//     }

//     const allowedExts = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.wma'];
//     const files = fs.readdirSync(folder);

//     const matched = files.find(file => {
//         const parsed = path.parse(file);
//         return parsed.name === num && allowedExts.includes(parsed.ext.toLowerCase());
//     });

//     if (!matched) {
//         stop(`"aud_haha" folder mein number "${num}" ki koi audio file nahi mili! (Available files: ${files.join(', ') || 'None'})`);
//     }

//     const fullPath = path.join(folder, matched);
//     console.log(`[✔] Audio file mil gayi: aud_haha/${matched}`);
//     return fullPath;
// }

// // Chrome ke zariye har image download aur verify karta hai
// async function prepareImages() {
//     fs.mkdirSync('frames', { recursive: true });
//     for (const file of fs.readdirSync('frames')) fs.unlinkSync(`frames/${file}`);

//     console.log('[*] Headless Chrome start ho raha hai...');
//     const browser = await puppeteer.launch({
//         headless: 'new',
//         args: [
//             '--no-sandbox',
//             '--disable-setuid-sandbox',
//             '--disable-dev-shm-usage',
//             '--disable-blink-features=AutomationControlled'
//         ]
//     });

//     let count = 0;

//     try {
//         const page = await browser.newPage();
//         await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

//         for (const url of IMAGE_URLS) {
//             try {
//                 console.log(`[*] Chrome mein URL open ho raha hai: ${url}`);
//                 let source = 'download.tmp';

//                 if (/^https?:\/\//i.test(url)) {
//                     const response = await page.goto(url, {
//                         waitUntil: 'networkidle2',
//                         timeout: 60000
//                     });

//                     if (!response || !response.ok()) {
//                         throw new Error(`HTTP Status ${response ? response.status() : 'No Response'}`);
//                     }

//                     const buffer = await response.buffer();
//                     if (!buffer || buffer.length < 1024) {
//                         throw new Error('Download hui file bohot chhoti ya corrupt hai');
//                     }

//                     fs.writeFileSync(source, buffer);
//                     console.log(`[+] Chrome ne image download kar li (${(buffer.length / 1024).toFixed(1)} KB)`);
//                 } else {
//                     if (!fs.existsSync(url)) throw new Error('File repo mein nahi mili');
//                     source = url;
//                 }

//                 const frame = `frames/frame_${String(count + 1).padStart(3, '0')}.png`;
//                 execFileSync('ffmpeg', [
//                     '-y', '-loglevel', 'error', '-i', source,
//                     '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,format=rgb24',
//                     '-frames:v', '1', frame
//                 ], { stdio: 'inherit' });

//                 if (!fs.existsSync(frame) || fs.statSync(frame).size === 0) {
//                     throw new Error('Image frame render fail ho gaya');
//                 }

//                 console.log(`[✔] Image verify aur ready: ${frame}`);
//                 count++;
//             } catch (error) {
//                 console.error(`[!] Yeh image fail hui: ${url} -> (${error.message})`);
//             }
//         }
//     } finally {
//         await browser.close();
//         console.log('[*] Chrome band kar diya gaya.');
//     }

//     return count;
// }

// // Images ka loop video banata hai (selected audio ke sath, ya silent audio ke sath)
// // Audio file ki exact duration (seconds) nikalta hai
// function getAudioDuration(audioPath) {
//     try {
//         const out = execFileSync('ffprobe', [
//             '-v', 'error',
//             '-show_entries', 'format=duration',
//             '-of', 'default=noprint_wrappers=1:nokey=1',
//             audioPath
//         ], { encoding: 'utf8' }).trim();
//         const sec = parseFloat(out);
//         return (!isNaN(sec) && sec > 0) ? sec : null;
//     } catch {
//         return null;
//     }
// }

// // Images ka loop video banata hai (poori audio length ke mutabiq taake audio beech mein cut na ho)
// function makeLoopVideo(count, audioPath) {
//     console.log('[*] Video tayyar ho rahi hai...');

//     // Agar bohot bara number ghalti se dala ho to safe limit (max 3600 sec) par rakhe
//     const safeSecPerImg = Math.min(Math.max(SECONDS_PER_IMAGE, 1), 3600);
//     const imagesTotalSec = count * safeSecPerImg;

//     let targetDuration = imagesTotalSec;
//     if (audioPath) {
//         const audioDuration = getAudioDuration(audioPath);
//         if (audioDuration) {
//             console.log(`[+] Audio duration: ${audioDuration.toFixed(2)} seconds`);
//             // Video kam az kam poori audio jitni lambi banegi taake audio cut na ho
//             targetDuration = Math.max(imagesTotalSec, audioDuration);
//         }
//     }

//     const videoInputArgs = count === 1
//         ? ['-loop', '1', '-i', 'frames/frame_001.png']
//         : ['-stream_loop', '-1', '-framerate', `1/${safeSecPerImg}`, '-i', 'frames/frame_%03d.png'];

//     const audioInputArgs = audioPath
//         ? ['-stream_loop', '-1', '-i', audioPath]
//         : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100'];

//     execFileSync('ffmpeg', [
//         '-y', '-loglevel', 'error',
//         ...videoInputArgs,
//         ...audioInputArgs,
//         '-map', '0:v:0',
//         '-map', '1:a:0',
//         '-vf', 'fps=30,format=yuv420p',
//         '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage',
//         '-b:v', '2500k', '-maxrate', '2500k', '-bufsize', '5000k', '-g', '60',
//         '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
//         '-t', String(targetDuration), 'loop.mp4'
//     ], { stdio: 'inherit' });
// }

// let current = null;
// let finished = false;

// function stopStream() {
//     console.log('[+] Time poora ho gaya. Broadcast band.');
//     finished = true;
//     if (current && (current.exitCode !== null || current.signalCode !== null)) process.exit(0);
//     if (current) {
//         current.kill('SIGINT');
//         setTimeout(() => current.kill('SIGKILL'), 10000);
//     }
// }

// function startStream() {
//     console.log('[*] Facebook par broadcast shuru...');
//     const ffmpeg = spawn('ffmpeg', [
//         '-loglevel', 'warning',
//         '-re', '-stream_loop', '-1', '-i', 'loop.mp4',
//         '-c', 'copy',
//         '-f', 'flv', `rtmps://live-api-s.facebook.com:443/rtmp/${FB_KEY}`
//     ], { stdio: 'inherit' });

//     current = ffmpeg;

//     ffmpeg.on('close', (code) => {
//         if (finished) process.exit(0);
//         console.log(`[!] Stream ruk gayi (code ${code}). 5 second baad dobara...`);
//         setTimeout(startStream, 5000);
//     });
// }

// async function main() {
//     if (!FB_KEY) stop('Facebook stream key nahi di.');
//     if (IMAGE_URLS.length === 0) stop('Image URL nahi diya.');

//     // Broadcast shuru karne se pehle audio check kar lein
//     const audioPath = findAudioFile(AUDIO_NUMBER);

//     const count = await prepareImages();
//     if (count === 0) stop('Koi bhi image download nahi hui. Broadcast cancel.');
//     console.log(`[+] Total ${count} image(s) verified aur ready.`);

//     makeLoopVideo(count, audioPath);
//     console.log(`[+] Broadcast ${DURATION_HOURS} ghante chalega.`);
//     startStream();
//     setTimeout(stopStream, DURATION_HOURS * 3600 * 1000);
// }

// main();













// ====== broadcast done to facebook , bas abb eek audio add karna hai jiss me mere audio huqy ( like guys Q aye hu , mere profile picture ko deko ) ===========================



// // Chrome (Puppeteer) se image download karo, verify karo, aur Facebook Live par broadcast karo.
// const fs = require('fs');
// const { spawn, execFileSync } = require('child_process');
// const puppeteer = require('puppeteer');

// const IMAGE_URLS = (process.env.IMAGE_URLS || '').split(',').map(u => u.trim()).filter(Boolean);
// const FB_KEY = (process.env.FACEBOOK_KEY || '').trim();
// const SECONDS_PER_IMAGE = parseInt(process.env.SECONDS_PER_IMAGE, 10) || 5;
// const DURATION_HOURS = Math.min(parseFloat(process.env.DURATION_HOURS) || 1, 5.8);

// function stop(message) {
//     console.error(`[ERROR] ${message}`);
//     process.exit(1);
// }

// // Chrome ke zariye har image download aur verify karta hai
// async function prepareImages() {
//     fs.mkdirSync('frames', { recursive: true });
//     for (const file of fs.readdirSync('frames')) fs.unlinkSync(`frames/${file}`);

//     console.log('[*] Headless Chrome start ho raha hai...');
//     const browser = await puppeteer.launch({
//         headless: 'new',
//         args: [
//             '--no-sandbox',
//             '--disable-setuid-sandbox',
//             '--disable-dev-shm-usage',
//             '--disable-blink-features=AutomationControlled'
//         ]
//     });

//     let count = 0;

//     try {
//         const page = await browser.newPage();
//         await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

//         for (const url of IMAGE_URLS) {
//             try {
//                 console.log(`[*] Chrome mein URL open ho raha hai: ${url}`);
//                 let source = 'download.tmp';

//                 if (/^https?:\/\//i.test(url)) {
//                     // Page load karke direct response capture karega
//                     const response = await page.goto(url, {
//                         waitUntil: 'networkidle2',
//                         timeout: 60000
//                     });

//                     if (!response || !response.ok()) {
//                         throw new Error(`HTTP Status ${response ? response.status() : 'No Response'}`);
//                     }

//                     const buffer = await response.buffer();

//                     // Check karein ke file asli image hai aur khali nahi hai
//                     if (!buffer || buffer.length < 1024) {
//                         throw new Error('Download hui file bohot chhoti ya corrupt hai');
//                     }

//                     fs.writeFileSync(source, buffer);
//                     console.log(`[+] Chrome ne image download kar li (${(buffer.length / 1024).toFixed(1)} KB)`);
//                 } else {
//                     if (!fs.existsSync(url)) throw new Error('File repo mein nahi mili');
//                     source = url;
//                 }

//                 // FFmpeg se verify aur 1280x720 frame mein convert karein
//                 const frame = `frames/frame_${String(count + 1).padStart(3, '0')}.png`;
//                 execFileSync('ffmpeg', [
//                     '-y', '-loglevel', 'error', '-i', source,
//                     '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,format=rgb24',
//                     '-frames:v', '1', frame
//                 ], { stdio: 'inherit' });

//                 if (!fs.existsSync(frame) || fs.statSync(frame).size === 0) {
//                     throw new Error('Image frame render fail ho gaya');
//                 }

//                 console.log(`[✔] Image verify aur ready: ${frame}`);
//                 count++;
//             } catch (error) {
//                 console.error(`[!] Yeh image fail hui: ${url} -> (${error.message})`);
//             }
//         }
//     } finally {
//         await browser.close();
//         console.log('[*] Chrome band kar diya gaya.');
//     }

//     return count;
// }

// // Saari images ki ek chhoti video banata hai (silent audio ke sath, Facebook ko audio chahiye)
// function makeLoopVideo(count) {
//     console.log('[*] Video tayyar ho rahi hai...');
//     execFileSync('ffmpeg', [
//         '-y', '-loglevel', 'error',
//         '-framerate', `1/${SECONDS_PER_IMAGE}`, '-i', 'frames/frame_%03d.png',
//         '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
//         '-vf', 'fps=30,format=yuv420p',
//         '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage',
//         '-b:v', '2500k', '-maxrate', '2500k', '-bufsize', '5000k', '-g', '60',
//         '-c:a', 'aac', '-b:a', '128k',
//         '-t', String(count * SECONDS_PER_IMAGE), 'loop.mp4'
//     ], { stdio: 'inherit' });
// }

// let current = null;
// let finished = false;

// function stopStream() {
//     console.log('[+] Time poora ho gaya. Broadcast band.');
//     finished = true;
//     if (current && (current.exitCode !== null || current.signalCode !== null)) process.exit(0);
//     if (current) {
//         current.kill('SIGINT');
//         setTimeout(() => current.kill('SIGKILL'), 10000);
//     }
// }

// function startStream() {
//     console.log('[*] Facebook par broadcast shuru...');
//     const ffmpeg = spawn('ffmpeg', [
//         '-loglevel', 'warning',
//         '-re', '-stream_loop', '-1', '-i', 'loop.mp4',
//         '-c', 'copy',
//         '-f', 'flv', `rtmps://live-api-s.facebook.com:443/rtmp/${FB_KEY}`
//     ], { stdio: 'inherit' });

//     current = ffmpeg;

//     ffmpeg.on('close', (code) => {
//         if (finished) process.exit(0);
//         console.log(`[!] Stream ruk gayi (code ${code}). 5 second baad dobara...`);
//         setTimeout(startStream, 5000);
//     });
// }

// async function main() {
//     if (!FB_KEY) stop('Facebook stream key nahi di.');
//     if (IMAGE_URLS.length === 0) stop('Image URL nahi diya.');
//     const count = await prepareImages();
//     if (count === 0) stop('Koi bhi image download nahi hui. Broadcast cancel.');
//     console.log(`[+] Total ${count} image(s) verified aur ready.`);
//     makeLoopVideo(count);
//     console.log(`[+] Broadcast ${DURATION_HOURS} ghante chalega.`);
//     startStream();
//     setTimeout(stopStream, DURATION_HOURS * 3600 * 1000);
// }

// main();










// // Image download karo aur Facebook Live par broadcast karo. Bas itna hi.
// const fs = require('fs');
// const { spawn, execFileSync } = require('child_process');

// const IMAGE_URLS = (process.env.IMAGE_URLS || '').split(',').map(u => u.trim()).filter(Boolean);
// const FB_KEY = (process.env.FACEBOOK_KEY || '').trim();
// const SECONDS_PER_IMAGE = parseInt(process.env.SECONDS_PER_IMAGE, 10) || 5;
// // GitHub job 6 ghante par band ho jata hai, is liye max 5.8 ghante
// const DURATION_HOURS = Math.min(parseFloat(process.env.DURATION_HOURS) || 1, 5.8);

// function stop(message) {
//     console.error(`[ERROR] ${message}`);
//     process.exit(1);
// }

// // Har image download karke 1280x720 frame banata hai (baqi jagah black)
// async function prepareImages() {
//     fs.mkdirSync('frames', { recursive: true });
//     for (const file of fs.readdirSync('frames')) fs.unlinkSync(`frames/${file}`);

//     let count = 0;
//     for (const url of IMAGE_URLS) {
//         try {
//             console.log(`[*] Downloading: ${url}`);
//             // Link ho to curl se download, warna repo mein rakhi file use hogi
//             let source = url;
//             if (/^https?:\/\//i.test(url)) {
//                 execFileSync('curl', [
//                     '-fsSL', '--retry', '3', '--max-time', '60',
//                     '-A', 'Mozilla/5.0', '-o', 'download.tmp', url
//                 ], { stdio: 'inherit' });
//                 source = 'download.tmp';
//             } else if (!fs.existsSync(url)) {
//                 throw new Error('file repo mein nahi mili');
//             }

//             const frame = `frames/frame_${String(count + 1).padStart(3, '0')}.png`;
//             execFileSync('ffmpeg', [
//                 '-y', '-loglevel', 'error', '-i', source,
//                 '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,format=rgb24',
//                 '-frames:v', '1', frame
//             ], { stdio: 'inherit' });
//             count++;
//         } catch (error) {
//             console.error(`[!] Yeh image load nahi hui: ${url} (${error.message})`);
//         }
//     }
//     return count;
// }

// // Saari images ki ek chhoti video banata hai (silent audio ke sath, Facebook ko audio chahiye)
// function makeLoopVideo(count) {
//     console.log('[*] Video tayyar ho rahi hai...');
//     execFileSync('ffmpeg', [
//         '-y', '-loglevel', 'error',
//         '-framerate', `1/${SECONDS_PER_IMAGE}`, '-i', 'frames/frame_%03d.png',
//         '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
//         '-vf', 'fps=30,format=yuv420p',
//         '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage',
//         '-b:v', '2500k', '-maxrate', '2500k', '-bufsize', '5000k', '-g', '60',
//         '-c:a', 'aac', '-b:a', '128k',
//         '-t', String(count * SECONDS_PER_IMAGE), 'loop.mp4'
//     ], { stdio: 'inherit' });
// }

// let current = null;
// let finished = false;

// // Time poora hone par stream band
// function stopStream() {
//     console.log('[+] Time poora ho gaya. Broadcast band.');
//     finished = true;
//     if (current.exitCode !== null || current.signalCode !== null) process.exit(0);
//     current.kill('SIGINT');
//     setTimeout(() => current.kill('SIGKILL'), 10000);
// }

// // Video ko hamesha loop karke Facebook par bhejta hai
// function startStream() {
//     console.log('[*] Facebook par broadcast shuru...');
//     const ffmpeg = spawn('ffmpeg', [
//         '-loglevel', 'warning',
//         '-re', '-stream_loop', '-1', '-i', 'loop.mp4',
//         '-c', 'copy',
//         '-f', 'flv', `rtmps://live-api-s.facebook.com:443/rtmp/${FB_KEY}`
//     ], { stdio: 'inherit' });

//     current = ffmpeg;

//     ffmpeg.on('close', (code) => {
//         if (finished) process.exit(0);
//         console.log(`[!] Stream ruk gayi (code ${code}). 5 second baad dobara...`);
//         setTimeout(startStream, 5000);
//     });
// }

// async function main() {
//     if (!FB_KEY) stop('Facebook stream key nahi di.');
//     if (IMAGE_URLS.length === 0) stop('Image URL nahi diya.');
//     const count = await prepareImages();
//     if (count === 0) stop('Koi bhi image download nahi hui.');
//     console.log(`[+] ${count} image(s) ready.`);
//     makeLoopVideo(count);
//     console.log(`[+] Broadcast ${DURATION_HOURS} ghante chalega.`);
//     startStream();
//     setTimeout(stopStream, DURATION_HOURS * 3600 * 1000);
// }

// main();


















// ========================= |||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||||| (((((((((((((((((((((((( ))))))))))))))))))))))))))))))))))))))))))))))))))))))) =============================================


// const puppeteer = require('puppeteer-extra');
// const StealthPlugin = require('puppeteer-extra-plugin-stealth');
// puppeteer.use(StealthPlugin());

// const fs = require('fs');
// const path = require('path');
// const os = require('os');
// const { spawn, execSync } = require('child_process');
// const { OBSWebSocket } = require('obs-websocket-js'); 

// // =========================================================================================
// // 🛡️ GLOBAL CRASH PREVENTION SHIELD
// // =========================================================================================
// process.on('uncaughtException', (err) => {
//     console.error('\n========================================');
//     console.error('[💥] UNCAUGHT EXCEPTION');
//     console.error(err);
//     console.error('========================================\n');
// });

// process.on('unhandledRejection', (reason) => {
//     console.error('\n========================================');
//     console.error('[💥] UNHANDLED REJECTION');
//     console.error(reason);
//     console.error('========================================\n');
// });

// const obs = new OBSWebSocket(); 

// // =========================================================================================
// // ⏱️ BIG VARIABLE: FORCE AUTO-REFRESH TIME
// // =========================================================================================
// const FORCE_REFRESH_MINUTES = 9; 
// const FORCE_REFRESH_MS = FORCE_REFRESH_MINUTES * 60 * 1000;
// const NO_REFRESH_DOMAINS = ['youtube.com', 'facebook.com', 'streamed.pk', 'cricstreams.', 'sport4u.online', 'website-vercel-helper-d-jaja-3-2.vercel.app', 'websitestream.netlify.app'];

// // =========================================================================================
// // 🛠️ OUR CUSTOM OVERLAY ENV VARIABLES
// // =========================================================================================
// const selectedQuality = process.env.STREAM_QUALITY || 'Original (1080p Max)';
// const selectedFormat = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
// const ENABLE_BLACK_OVERLAY = process.env.ENABLE_BLACK_OVERLAY || 'OFF';
// const BLACK_OVERLAY_OPACITY = process.env.BLACK_OVERLAY_OPACITY || '100';
// const ENABLE_STREAM_AUDIO = process.env.ENABLE_STREAM_AUDIO !== 'OFF';
// const ENABLE_VOICE_CHANGER = process.env.ENABLE_VOICE_CHANGER === 'ON';
// const ENABLE_BACKGROUND_AUDIO = process.env.ENABLE_BACKGROUND_AUDIO === 'ON';
// const ENABLE_PIC_OVERLAY = process.env.ENABLE_PIC_OVERLAY === 'ON';
// const ENABLE_TEXT_OVERLAY = process.env.ENABLE_TEXT_OVERLAY === 'ON';
// const VIDEO_OVERLAY_MODE = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
// const VIDEO_OVERLAY_POSITION = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
// const VIDEO_SHOW_TIME = parseInt(process.env.VIDEO_SHOW_TIME) || 10;
// const VIDEO_HIDE_TIME = parseInt(process.env.VIDEO_HIDE_TIME) || 5;

// const WATERMARK_ICON_INPUT = process.env.WATERMARK_ICON || 'Football ⚽';
// const CENTER_POWER_TEXT = process.env.CENTER_POWER_TEXT || 'None';
// let MATCH_ICON = '⚽';
// if (WATERMARK_ICON_INPUT.includes('Cricket')) MATCH_ICON = '🏏';
// else if (WATERMARK_ICON_INPUT.includes('Both')) MATCH_ICON = '⚽ 🏏';

// const SERVER_SELECTION = process.env.SERVER_SELECTION || 'None';
// const PROXY_ENGINE = process.env.PROXY_ENGINE || 'Cloudflare WARP (Recommended)';

// const YT_KEY = process.env.YOUTUBE_KEY || '';
// const FB_KEY = process.env.FACEBOOK_KEY || '';
// const PIC_URLS_INPUT = process.env.PIC_URLS || '';

// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH UEFA NATIONS LEAGUE)
// // =========================================================================================
// // const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// // const TEAM_DB = {
// //     // --- UEFA NATIONS LEAGUE A GROUPS ---
// //     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' },
// //     3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
// //     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
// //     7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
// //     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' },
// //     11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
// //     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' },
// //     15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

// //     // --- OTHER TOP COUNTRIES ---
// //     21: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 22: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
// //     23: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 24: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
// //     25: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 26: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
// //     27: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 28: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
// //     29: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 30: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

// //     // --- CLUBS (Original Wikimedia SVGs - No Size Errors) ---
// //     51: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
// //     52: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
// //     53: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
// //     54: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
// //     55: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
// //     56: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
// //     57: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
// //     58: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
// //     59: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
// //     60: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
// //     61: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' }
// // };


// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH ALL UEFA LEAGUES A, B, C, D)
// // =========================================================================================
// const SCOREBOARD_LEAGUE = process.env.SCOREBOARD_LEAGUE || 'OFF';
// const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// const TEAM_DB = {
//     // --- UEFA LEAGUE A ---
//     // Group A1
//     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' }, 3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
//     // Group A2
//     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' }, 7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
//     // Group A3
//     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' }, 11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
//     // Group A4
//     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' }, 15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

//     // --- UEFA LEAGUE B ---
//     // Group B1
//     17: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 18: { name: 'Switzerland', flag: 'https://flagcdn.com/w40/ch.png' }, 19: { name: 'Slovenia', flag: 'https://flagcdn.com/w40/si.png' }, 20: { name: 'North Macedonia', flag: 'https://flagcdn.com/w40/mk.png' },
//     // Group B2
//     21: { name: 'Hungary', flag: 'https://flagcdn.com/w40/hu.png' }, 22: { name: 'Ukraine', flag: 'https://flagcdn.com/w40/ua.png' }, 23: { name: 'Georgia', flag: 'https://flagcdn.com/w40/ge.png' }, 24: { name: 'Northern Ireland', flag: 'https://flagcdn.com/w40/gb-nir.png' },
//     // Group B3
//     25: { name: 'Israel', flag: 'https://flagcdn.com/w40/il.png' }, 26: { name: 'Austria', flag: 'https://flagcdn.com/w40/at.png' }, 27: { name: 'Republic of Ireland', flag: 'https://flagcdn.com/w40/ie.png' }, 28: { name: 'Kosovo', flag: 'https://flagcdn.com/w40/xk.png' },
//     // Group B4
//     29: { name: 'Poland', flag: 'https://flagcdn.com/w40/pl.png' }, 30: { name: 'Bosnia and Herzegovina', flag: 'https://flagcdn.com/w40/ba.png' }, 31: { name: 'Romania', flag: 'https://flagcdn.com/w40/ro.png' }, 32: { name: 'Sweden', flag: 'https://flagcdn.com/w40/se.png' },

//     // --- UEFA LEAGUE C ---
//     // Group C1
//     33: { name: 'Albania', flag: 'https://flagcdn.com/w40/al.png' }, 34: { name: 'Finland', flag: 'https://flagcdn.com/w40/fi.png' }, 35: { name: 'Belarus', flag: 'https://flagcdn.com/w40/by.png' }, 36: { name: 'San Marino', flag: 'https://flagcdn.com/w40/sm.png' },
//     // Group C2
//     37: { name: 'Montenegro', flag: 'https://flagcdn.com/w40/me.png' }, 38: { name: 'Armenia', flag: 'https://flagcdn.com/w40/am.png' }, 39: { name: 'Cyprus', flag: 'https://flagcdn.com/w40/cy.png' }, 40: { name: 'Latvia', flag: 'https://flagcdn.com/w40/lv.png' },
//     // Group C3
//     41: { name: 'Kazakhstan', flag: 'https://flagcdn.com/w40/kz.png' }, 42: { name: 'Slovakia', flag: 'https://flagcdn.com/w40/sk.png' }, 43: { name: 'Faroe Islands', flag: 'https://flagcdn.com/w40/fo.png' }, 44: { name: 'Moldova', flag: 'https://flagcdn.com/w40/md.png' },
//     // Group C4
//     45: { name: 'Iceland', flag: 'https://flagcdn.com/w40/is.png' }, 46: { name: 'Bulgaria', flag: 'https://flagcdn.com/w40/bg.png' }, 47: { name: 'Estonia', flag: 'https://flagcdn.com/w40/ee.png' }, 48: { name: 'Luxembourg', flag: 'https://flagcdn.com/w40/lu.png' },

//     // --- UEFA LEAGUE D ---
//     // Group D1
//     49: { name: 'Malta', flag: 'https://flagcdn.com/w40/mt.png' }, 50: { name: 'Gibraltar', flag: 'https://flagcdn.com/w40/gi.png' }, 51: { name: 'Andorra', flag: 'https://flagcdn.com/w40/ad.png' },
//     // Group D2
//     52: { name: 'Lithuania', flag: 'https://flagcdn.com/w40/lt.png' }, 53: { name: 'Azerbaijan', flag: 'https://flagcdn.com/w40/az.png' }, 54: { name: 'Liechtenstein', flag: 'https://flagcdn.com/w40/li.png' },

//     // --- OTHER TOP COUNTRIES ---
//     61: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 62: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
//     63: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 64: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
//     65: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 66: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
//     67: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 68: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
//     69: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 70: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

//     // --- CLUBS ---
//     81: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
//     82: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     83: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     84: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     85: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
//     86: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     87: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     88: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
//     89: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     90: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
//     91: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' },




// // --- PREMIER LEAGUE ---
//     101: { name: 'AFC Bournemouth', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     102: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     103: { name: 'Aston Villa', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     104: { name: 'Brentford', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     105: { name: 'Brighton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     106: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     107: { name: 'Coventry City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     108: { name: 'Crystal Palace', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     109: { name: 'Everton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     110: { name: 'Fulham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     111: { name: 'Hull City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     112: { name: 'Ipswich Town', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     113: { name: 'Leeds United', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     114: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' }, 
//     115: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     116: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     117: { name: 'Newcastle', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     118: { name: 'Nott\'m Forest', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     119: { name: 'Sunderland', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     120: { name: 'Tottenham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LALIGA ---
//     121: { name: 'Athletic Club', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     122: { name: 'Atletico Madrid', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     123: { name: 'CA Osasuna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     124: { name: 'Deportivo Alaves', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     125: { name: 'Elche CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     126: { name: 'FC Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     127: { name: 'Getafe CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     128: { name: 'Levante UD', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     129: { name: 'Malaga CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     130: { name: 'Rayo Vallecano', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     131: { name: 'RC Celta', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     132: { name: 'Deportivo La Coruna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     133: { name: 'Espanyol', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     134: { name: 'Real Betis', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     135: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' },
//     136: { name: 'Racing Santander', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     137: { name: 'Real Sociedad', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     138: { name: 'Sevilla FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     139: { name: 'Valencia CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     140: { name: 'Villarreal CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- BUNDESLIGA ---
//     141: { name: 'FC Koln', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     142: { name: 'Union Berlin', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     143: { name: 'Mainz 05', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     144: { name: 'Bayer Leverkusen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     145: { name: 'Borussia Dortmund', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     146: { name: 'M\'gladbach', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     147: { name: 'Eintracht Frankfurt', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     148: { name: 'FC Augsburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     149: { name: 'FC Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' },
//     150: { name: 'Schalke 04', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     151: { name: 'Hamburger SV', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     152: { name: 'RB Leipzig', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     153: { name: 'SC Freiburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     154: { name: 'SC Paderborn', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     155: { name: 'SV Elversberg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     156: { name: 'Werder Bremen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     157: { name: 'TSG Hoffenheim', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     158: { name: 'VfB Stuttgart', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LIGUE 1 ---
//     159: { name: 'AJ Auxerre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     160: { name: 'Angers SCO', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     161: { name: 'AS Monaco', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     162: { name: 'ES Troyes', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     163: { name: 'FC Lorient', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     164: { name: 'Le Havre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     165: { name: 'Le Mans', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     166: { name: 'LOSC Lille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     167: { name: 'OGC Nice', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     168: { name: 'Marseille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     169: { name: 'Lyon', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     170: { name: 'Paris FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     171: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     172: { name: 'RC Lens', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     173: { name: 'Strasbourg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     174: { name: 'Stade Brestois', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     175: { name: 'Stade Rennais', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     176: { name: 'Toulouse FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- CRICKET (OFFICIAL COUNTRY FLAGS) ---
//     201: { name: 'Afghanistan', flag: 'https://flagcdn.com/w40/af.png' }, 202: { name: 'Australia', flag: 'https://flagcdn.com/w40/au.png' },
//     203: { name: 'Bangladesh', flag: 'https://flagcdn.com/w40/bd.png' }, 204: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' },
//     205: { name: 'India', flag: 'https://flagcdn.com/w40/in.png' }, 206: { name: 'Ireland', flag: 'https://flagcdn.com/w40/ie.png' },
//     207: { name: 'New Zealand', flag: 'https://flagcdn.com/w40/nz.png' }, 208: { name: 'Pakistan', flag: 'https://flagcdn.com/w40/pk.png' },
//     209: { name: 'South Africa', flag: 'https://flagcdn.com/w40/za.png' }, 210: { name: 'Sri Lanka', flag: 'https://flagcdn.com/w40/lk.png' },
//     211: { name: 'West Indies', flag: 'https://flagcdn.com/w40/jm.png' }, 212: { name: 'Zimbabwe', flag: 'https://flagcdn.com/w40/zw.png' },
//     213: { name: 'Canada', flag: 'https://flagcdn.com/w40/ca.png' }, 214: { name: 'Namibia', flag: 'https://flagcdn.com/w40/na.png' },
//     215: { name: 'Nepal', flag: 'https://flagcdn.com/w40/np.png' }, 216: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
//     217: { name: 'Oman', flag: 'https://flagcdn.com/w40/om.png' }, 218: { name: 'Papua New Guinea', flag: 'https://flagcdn.com/w40/pg.png' },
//     219: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 220: { name: 'UAE', flag: 'https://flagcdn.com/w40/ae.png' },
//     221: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }
// };


// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)

// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)
// // =========================================================================================
// let picSequenceData = []; // Ab sirf string nahi, objects save honge { src, duration }

// async function loadAllPictures() {
//     if (!ENABLE_PIC_OVERLAY) return;
//     picSequenceData = [];
    
//     // 1. Local Images (2 Seconds = 2000ms)
//     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
//     let seqIndex = 1;
//     while(true) {
//         let found = false;
//         for (let ext of possiblePicExts) {
//             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
//             if (fs.existsSync(tempPath)) {
//                 let extName = ext.replace('.', '');
//                 if (extName === 'jpg') extName = 'jpeg';
//                 const base64Data = fs.readFileSync(tempPath).toString('base64');
//                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
//                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
//                 found = true;
//                 break;
//             }
//         }
//         if (!found) break; 
//         seqIndex++;
//     }

//     // 2. URL Images Download (1 Second = 1000ms)
//     const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.startsWith('http'));
//     for (let i = 0; i < urls.length; i++) {
//         try {
//             console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
//             const resp = await fetch(urls[i]);
//             const arrayBuffer = await resp.arrayBuffer();
//             const base64Data = Buffer.from(arrayBuffer).toString('base64');
//             const contentType = resp.headers.get('content-type') || 'image/jpeg';
//             picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
//             console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
//         } catch(e) {
//             console.log(`[❌] Failed to download URL Pic ${i+1}: ${urls[i]}`);
//         }
//     }
// }


// // async function loadAllPictures() {
// //     if (!ENABLE_PIC_OVERLAY) return;
// //     picSequenceData = [];
    
// //     // 1. Local Images (2 Seconds = 2000ms)
// //     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
// //     let seqIndex = 1;
// //     while(true) {
// //         let found = false;
// //         for (let ext of possiblePicExts) {
// //             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
// //             if (fs.existsSync(tempPath)) {
// //                 let extName = ext.replace('.', '');
// //                 if (extName === 'jpg') extName = 'jpeg';
// //                 const base64Data = fs.readFileSync(tempPath).toString('base64');
// //                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
// //                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
// //                 found = true;
// //                 break;
// //             }
// //         }
// //         if (!found) break; 
// //         seqIndex++;
// //     }

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     // const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.length > 0);

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     const urls = PIC_URLS_INPUT.split('::').map(u => u.trim()).filter(u => u.length > 0);
    
// //     for (let i = 0; i < urls.length; i++) {
// //         try {
// //             if (urls[i].startsWith('data:image')) {
// //                 // Agar input pehle se Base64 hai, toh seedha add kar do (Download ki zaroorat nahi)
// //                 picSequenceData.push({ src: urls[i], duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded Base64 Pic ${i+1} (1s)`);
                
// //             } else if (urls[i].startsWith('http')) {
// //                 // Agar normal URL hai, toh fetch karke Base64 banalo
// //                 console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
// //                 const resp = await fetch(urls[i]);
// //                 const arrayBuffer = await resp.arrayBuffer();
// //                 const base64Data = Buffer.from(arrayBuffer).toString('base64');
// //                 const contentType = resp.headers.get('content-type') || 'image/jpeg';
                
// //                 picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
// //             }
// //         } catch(e) {
// //             console.log(`[❌] Failed to process Pic ${i+1}`);
// //         }
// //     }
// // }


// // =========================================================================================
// // 🎬 VIDEO OVERLAY PRELOAD (Base64)
// // =========================================================================================
// let videoOverlayBase64 = null;
// if (VIDEO_OVERLAY_MODE !== 'OFF') {
//     const videoOverlayPath = path.join(process.cwd(), 'video', 'video1.mp4'); 
//     if (fs.existsSync(videoOverlayPath)) {
//         const base64Data = fs.readFileSync(videoOverlayPath).toString('base64');
//         videoOverlayBase64 = `data:video/mp4;base64,${base64Data}`;
//         console.log(`[🎬] Found Video Overlay: video1.mp4 loaded into memory successfully.`);
//     } else {
//         console.log(`[🎬] Video Overlay NOT found. Skipping video overlay function.`);
//     }
// }

// let RES_W = 1920, RES_H = 1080, BITRATE = 5000;
// if (selectedQuality === '360p') { RES_W = 640; RES_H = 360; BITRATE = 800; }
// else if (selectedQuality === '480p') { RES_W = 854; RES_H = 480; BITRATE = 1500; }
// else if (selectedQuality === '720p') { RES_W = 1280; RES_H = 720; BITRATE = 3000; }
// else if (selectedQuality === '1080p') { RES_W = 1920; RES_H = 1080; BITRATE = 4500; }

// if (selectedFormat.includes('Shorts')) { let temp = RES_W; RES_W = RES_H; RES_H = temp; }
// console.log(`[🚀] Smart Engine Locked to: ${RES_W}x${RES_H} @ ${BITRATE}kbps`);

// // =========================================================================================
// // 🔄 DYNAMIC URL PARSER & PHASE SCHEDULER
// // =========================================================================================
// function parseDurationToMs(str) {
//     if (!str || str.toLowerCase() === 'none') return null;
//     let ms = 0; const hMatch = str.match(/(\d+)\s*h/i); const mMatch = str.match(/(\d+)\s*m/i);
//     if (hMatch) ms += parseInt(hMatch[1]) * 60 * 60 * 1000;
//     if (mMatch) ms += parseInt(mMatch[1]) * 60 * 1000;
//     return ms > 0 ? ms : null;
// }

// let rawUrls = (process.env.TARGET_URLS || '').trim();
// let IS_EMPTY_URL = false; // 🟢 Naya flag

// // Agar input empty hai ya kisi ne "None" likha hai
// if (rawUrls === '' || rawUrls.toLowerCase() === 'none') {
//     rawUrls = 'about:blank::None'; // Black blank page set karega
//     IS_EMPTY_URL = true; // 🟢 Flag ON kar diya
// }

// let phases = [];
// rawUrls.split('|').forEach(phaseStr => {
//     let parts = phaseStr.split('::');
//     let urlsPart = parts[0].trim();
//     let durationPart = parts.length > 1 ? parts[1].trim() : 'None';
    
//     let phaseUrls = urlsPart.split(',').map(u => {
//     let trimmed = u.trim();
//     let hangThreshold = 8000; 
//     if (trimmed.startsWith('!')) { hangThreshold = 20000; trimmed = trimmed.substring(1); }
//     // 🟢 UPDATE: Agar 'about:blank' hai toh uske aage https:// mat lagao
//     if (!trimmed.startsWith('http') && trimmed !== 'about:blank') trimmed = 'https://' + trimmed;
//     return { url: trimmed, hangTime: hangThreshold };
// }).filter(u => u.url !== 'https://');
    
//     if (phaseUrls.length > 0) {
//         phases.push({ urls: phaseUrls, durationStr: durationPart, durationMs: parseDurationToMs(durationPart) });
//     }
// });

// if (phases.length === 0) {
//     phases.push({ urls: [{ url: 'https://dadocric.st/player.php?id=starsp3&v=m', hangTime: 8000 }], durationStr: 'None', durationMs: null });
// }

// const DIRECT_VIDEO_URL = process.env.DIRECT_VIDEO_URL || 'None';

// let currentPhaseIndex = 0;
// let urlList = phases[currentPhaseIndex].urls;
// let currentUrlIndex = 0;
// let phaseEndTime = null;

// // =========================================================================================
// // 🎬 LOCAL VIDEO BROADCAST LOGIC (Overwrites Target URLs if video is downloaded)
// // =========================================================================================
// const localVideoPath = path.join(process.cwd(), 'live_video.mp4');
// if (fs.existsSync(localVideoPath)) {
//     console.log(`\n[🎥] LOCAL VIDEO DETECTED! Switching to Zero-Lag Local Player...`);
    
//     const htmlContent = `
//     <html style="margin:0; padding:0; background:black; overflow:hidden;">
//     <head><title>Live Video Player</title></head>
//     <body style="margin:0; padding:0; background:black; overflow:hidden; display:flex; justify-content:center; align-items:center; height:100vh;">
//         <video id="mainVideo" src="file://${localVideoPath.replace(/\\/g, '/')}" autoplay loop playsinline style="width:100vw; height:100vh; object-fit:contain; border:none;"></video>
//         <script>
//             const v = document.getElementById('mainVideo');
//             v.volume = 1.0;
//             v.muted = false;
//             v.play().catch(e => console.log('Autoplay blocked...'));
//         </script>
//     </body>
//     </html>`;
    
//     const htmlPath = path.join(process.cwd(), 'player.html');
//     fs.writeFileSync(htmlPath, htmlContent);
    
//     phases = [{
//         urls: [{ url: 'file://' + htmlPath.replace(/\\/g, '/'), hangTime: 8000 }],
//         durationStr: 'None',
//         durationMs: null
//     }];
//     currentPhaseIndex = 0;
//     urlList = phases[currentPhaseIndex].urls;
//     currentUrlIndex = 0;
//     IS_EMPTY_URL = true; // Stop watchdog refresh for local file
//     console.log(`[🚀] Local Player Locked & Ready: ${urlList[0].url}\n`);
// } else {
//     console.log(`\n[📅] TOTAL SCHEDULED MATCHES/PHASES: ${phases.length}`);
//     phases.forEach((p, i) => console.log(`  -> Phase ${i + 1}: ${p.urls.length} URLs | Duration: ${p.durationStr}`));
// }

// // Single System Variables
// let browserArgs = [];
// let browser = null; 
// let page = null;
// let obsProcess = null; let audioProcesses = [];

// async function createBrowserInstance(args) {
//     return await puppeteer.launch({
//         headless: false, 
//         defaultViewport: { width: RES_W, height: RES_H },
//         ignoreDefaultArgs: ['--enable-automation'], 
//         args: args
//     });
// }

// // =========================================================================================
// // 🛡️ OVERLAYS (Restored to Original)
// // =========================================================================================
// async function injectBlackOverlay(page) {
//     if (!page || ENABLE_BLACK_OVERLAY === 'OFF') return;
//     try {
//         await page.evaluate((overlayMode, opacityVal) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-black-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-black-overlay';
                        
//                         let rawOpacity = parseInt(opacityVal);
//                         let mainOpacity = rawOpacity > 100 ? 1 : (rawOpacity / 100);
//                         let baseCss = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; pointer-events: none !important; z-index: 2147483646 !important; opacity: ${mainOpacity} !important;`;
                        
//                         if (overlayMode.includes('Borders')) {
//                             container.style.cssText = baseCss;
//                             const topBlock = document.createElement('div'); topBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 40% !important; background-color: #000000 !important;`;
//                             const bottomBlock = document.createElement('div'); bottomBlock.style.cssText = `position: absolute !important; bottom: 0 !important; left: 0 !important; width: 100% !important; height: 30% !important; background-color: #000000 !important;`;
//                             const leftBlock = document.createElement('div'); leftBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 20% !important; height: 100% !important; background-color: #000000 !important;`;
//                             const rightBlock = document.createElement('div'); rightBlock.style.cssText = `position: absolute !important; top: 0 !important; right: 0 !important; width: 40% !important; height: 100% !important; background-color: #000000 !important;`;
//                             container.appendChild(topBlock); container.appendChild(bottomBlock); container.appendChild(leftBlock); container.appendChild(rightBlock);
//                         } else if (overlayMode.includes('Full Black')) { 
//                             container.style.cssText = baseCss + `background-color: #000000 !important;`; 
//                         } else if (overlayMode.includes('Tiny Holes')) { 
//                             let holeSize = 1;
//                             let extraDim = 0;
                            
//                             // Agar 100% se zyada ho, toh holes shrink honge aur overall shade dark hoga
//                             if (rawOpacity > 100) {
//                                 holeSize = Math.max(0.1, 1 - ((rawOpacity - 100) / 100)); // Shrinks hole physical size
//                                 extraDim = Math.min(1, (rawOpacity - 100) / 100);         // Increases background darkness
//                             }
                            
//                             // Updated Tiny Holes Pattern
//                             container.style.cssText = baseCss + `background-image: radial-gradient(circle, transparent ${holeSize}px, #000000 ${holeSize + 0.5}px) !important; background-size: 6px 6px !important; background-color: rgba(0, 0, 0, ${extraDim}) !important;`; 
                            
//                             // Aggressive Dimmer for 100+ Opacity
//                             if (rawOpacity > 100) {
//                                 const darkBlanket = document.createElement('div');
//                                 darkBlanket.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 100% !important; background-color: rgba(0, 0, 0, ${extraDim * 0.7}) !important; pointer-events: none !important; border: none !important; z-index: 1 !important;`;
//                                 container.appendChild(darkBlanket);
//                             }
//                         }
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, ENABLE_BLACK_OVERLAY, BLACK_OVERLAY_OPACITY);
//     } catch (e) {}
// }

// async function injectOfficialWatermark(page) {
//      if (!page || !ENABLE_TEXT_OVERLAY) return;
//      try {
//         await page.evaluate((icon, powerText) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-watermark')) {
//                         const overlay = document.createElement('div'); overlay.id = 'sport4u-watermark';

//                         let powerTextHTML = '';
//                         if (powerText && powerText.toLowerCase() !== 'none' && powerText.trim() !== '') {
//                             powerTextHTML = `
//                                 <div style="
//                                     display: inline-block;
//                                     font-size: 5.5vmin; 
//                                     font-weight: 900; 
//                                     text-transform: uppercase;
//                                     letter-spacing: 3px;
//                                     margin-bottom: 2vh;
//                                     padding: 1.2vh 4vw;
//                                     border-radius: 12px;
//                                     color: #ffffff; /* Solid White Text for 100% visibility */
//                                     text-shadow: 2px 2px 4px rgba(0,0,0,1), 0 0 15px rgba(255,255,255,0.6);
//                                     /* Box ka background jo color change karega */
//                                     background: linear-gradient(90deg, rgba(229, 9, 20, 0.85), rgba(255, 115, 0, 0.85), rgba(122, 0, 255, 0.85), rgba(229, 9, 20, 0.85));
//                                     background-size: 200% auto;
//                                     border: 2px solid rgba(255, 255, 255, 0.5);
//                                     box-shadow: 0 10px 25px rgba(0, 0, 0, 0.9), 0 0 25px rgba(255, 115, 0, 0.6);
//                                     animation: bgBoxShift 3s linear infinite, floatPulse 4s ease-in-out infinite;
//                                 ">
//                                     ${powerText}
//                                 </div>
//                             `;
//                         }

//                         overlay.innerHTML = `
//                             <div style="
//                                 font-size: 3.5vmin; 
//                                 margin-top: 2vh; 
//                                 color: #dddddd; 
//                                 text-shadow: 1px 1px 2px #000; 
//                                 text-align: center;
//                                 padding: 3vh;
//                                 border-radius: 15px;
//                                 background: linear-gradient(270deg, #1a0b1c, #0d1a26, #1c110a, #0a1c13, #1c0a0a);
//                                 background-size: 800% 800%;
//                                 animation: moveBg 12s ease infinite, colorShift 120s linear infinite;
//                             ">
//                                 ${powerTextHTML}

                                
                                
//                                 <div style="
//                                     display: flex;
//                                     justify-content: flex-end;
//                                     padding-right: 4%;
//                                     margin-top: 1.6vh;
//                                 ">
//                                     <div style="
//                                         display: inline-flex;
//                                         align-items: center;
//                                         gap: 6px;
//                                         background: linear-gradient(180deg, #0f3d29 0%, #061f14 100%);
//                                         border: 1.5px solid #d4af37;
//                                         color: #f3d478;
//                                         font-family: 'Georgia', serif;
//                                         font-weight: 700;
//                                         font-size: 2vmin;
//                                         letter-spacing: 1px;
//                                         padding: 0.5vh 2.2vw;
//                                         border-radius: 50px;
//                                         box-shadow: 0 4px 14px rgba(0, 0, 0, 0.7), 0 0 12px rgba(46, 204, 113, 0.25);
//                                     ">
//                                         TRUSTED & VERIFIED <span style="color: #4ade80; font-family: sans-serif; font-weight: 900;">✔</span>
//                                     </div>
//                                 </div>
//                             </div>

//                             <style>
//                                 @keyframes moveBg { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
//                                 @keyframes colorShift { 0% { filter: hue-rotate(0deg); } 100% { filter: hue-rotate(3600deg); } }
                                
//                                 /* Box Background Animation */
//                                 @keyframes bgBoxShift { to { background-position: 200% center; } }
                                
//                                 /* Floating and Pulsing Animation */
//                                 @keyframes floatPulse { 
//                                     0%, 100% { transform: translateY(0px) scale(1); box-shadow: 0 10px 25px rgba(0,0,0,0.9), 0 0 25px rgba(255, 115, 0, 0.6); } 
//                                     50% { transform: translateY(-8px) scale(1.03); box-shadow: 0 15px 35px rgba(0,0,0,1), 0 0 40px rgba(122, 0, 255, 0.8); } 
//                                 }
//                             </style>
//                         `;
                        
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important; background-color: rgba(0, 0, 0, 0.70) !important; color: #ffffff !important; padding: 1vh 2vw !important; font-family: 'Segoe UI', Arial, sans-serif !important; font-size: 4vmin !important; font-weight: bold !important; text-align: center !important; border-top: 0.3vmin solid #e50914 !important; border-bottom: 0.3vmin solid #e50914 !important; width: 100vw !important; height: auto !important; max-height: none !important; overflow: visible !important; box-sizing: border-box !important; display: flex !important; flex-direction: column !important; justify-content: flex-start !important; align-items: center !important; pointer-events: none !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, MATCH_ICON, CENTER_POWER_TEXT); 
//     } catch (e) {}
// }

// async function injectRandomPicOverlay(page) {
//     if (!page || !ENABLE_PIC_OVERLAY || picSequenceData.length === 0) return;
//     try {
//         await page.evaluate((picArray) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-random-pic')) {
//                         const overlay = document.createElement('img'); overlay.id = 'sport4u-random-pic';
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; object-fit: contain !important; z-index: 2147483647 !important; pointer-events: none !important; display: none !important; background-color: transparent !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
                        
//                         function triggerRandomShow() {
//                             if (!document.getElementById('sport4u-random-pic')) return; 
//                             const nextShowDelay = Math.floor(Math.random() * (15000 - 5000 + 1)) + 5000;
//                             setTimeout(() => {
//                                 const img = document.getElementById('sport4u-random-pic');
//                                 if (img) {
//                                     img.style.setProperty('display', 'block', 'important');
//                                     let currentSeqIndex = 0; 
//                                     img.src = picArray[currentSeqIndex].src; 
                                    
//                                     function showNext() {
//                                         currentSeqIndex++;
//                                         if(currentSeqIndex >= picArray.length) { 
//                                             img.style.setProperty('display', 'none', 'important'); 
//                                             triggerRandomShow(); 
//                                         } else { 
//                                             img.src = picArray[currentSeqIndex].src; 
//                                             setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                         }
//                                     }
//                                     setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                 }
//                             }, nextShowDelay);
//                         }
//                         triggerRandomShow();
//                     }
//                 } catch(e) {}
//             }, 2000); 
//         }, picSequenceData);
//     } catch (e) {}
// }

// async function injectVideoOverlay(page) {
//     if (!page || !videoOverlayBase64 || VIDEO_OVERLAY_MODE === 'OFF') return;
//     try {
//         await page.evaluate((base64Video, mode, position, showSecs, hideSecs) => {
//             let videoState = 'waiting'; 
//             let secondsCounter = 0;
//             setInterval(() => {
//                 try {
//                     let vid = document.getElementById('sport4u-video-overlay');
//                     if (!vid) {
//                         vid = document.createElement('video');
//                         vid.id = 'sport4u-video-overlay'; vid.src = base64Video; vid.muted = true; vid.playsInline = true; vid.loop = true;
                        
//                         // Smart Positioning System
//                         let posCss = '';
//                         if (position === 'Top Left') posCss = 'top: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Top Right') posCss = 'top: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Top Center') posCss = 'top: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
//                         else if (position === 'Middle Center') posCss = 'top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;';
//                         else if (position === 'Bottom Left') posCss = 'bottom: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Bottom Right') posCss = 'bottom: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Bottom Center') posCss = 'bottom: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
                        
//                         vid.style.cssText = `position: fixed !important; width: 25vw !important; z-index: 2147483648 !important; pointer-events: none !important; background-color: transparent !important; transition: opacity 1s ease-in-out !important; border-radius: 12px !important; box-shadow: 0px 10px 30px rgba(0,0,0,0.8) !important; opacity: 0 !important; ${posCss}`;
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(vid);
                        
//                         if (mode.includes('Always ON')) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.play().catch(()=>{}); 
//                         }
//                         videoState = 'waiting'; secondsCounter = 0;
//                     }
//                     if (mode.includes('Always ON')) { if (vid.paused) vid.play().catch(()=>{}); return; }
                    
//                     if (videoState === 'waiting') {
//                         secondsCounter++;
//                         if (secondsCounter >= hideSecs) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.currentTime = 0; 
//                             vid.play().catch(()=>{}); 
//                             videoState = 'playing'; 
//                             secondsCounter = 0; 
//                         }
//                     } else if (videoState === 'playing') {
//                         secondsCounter++;
//                         if (secondsCounter >= showSecs) { 
//                             vid.style.setProperty('opacity', '0', 'important'); 
//                             vid.pause(); 
//                             videoState = 'waiting'; 
//                             secondsCounter = 0; 
//                         }
//                     }
//                 } catch(e) {}
//             }, 1000); 
// }, videoOverlayBase64, VIDEO_OVERLAY_MODE, VIDEO_OVERLAY_POSITION, VIDEO_SHOW_TIME, VIDEO_HIDE_TIME);
//     } catch (e) {}
// }

// async function injectScoreboardOverlay(page) {
//     if (!page || SCOREBOARD_MATCHES === 'OFF' || SCOREBOARD_MATCHES.trim() === '') return;
//     try {
//         await page.evaluate((matchesStr, teamDB) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-scoreboard-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-scoreboard-overlay';
                        
//                         // Bottom 30% Fixed Container
//                         container.style.cssText = `position: fixed !important; bottom: 0 !important; left: 0 !important; width: 100vw !important; height: 35vh !important; pointer-events: none !important; z-index: 2147483648 !important; background: rgba(0, 0, 0, 0.75) !important; padding: 1.5vh 2vw !important; box-sizing: border-box !important; border-top: 2px solid #e50914 !important; display: flex !important; flex-direction: column !important; flex-wrap: wrap !important; align-content: flex-start !important; gap: 0.5vh 3vw !important;`;

//                         // Pura text pehle '|' se todain taake Leagues alag ho jayein
//                         let leagueGroups = matchesStr.split('|').map(g => g.trim()).filter(g => g.length > 0);

//                         leagueGroups.forEach((group) => {
//                             // Har group ko '=' se todain taake League Name aur Matches alag hon
//                             let parts = group.split('=');
//                             let leagueName = parts.length > 1 ? parts[0].trim() : '';
//                             let matchData = parts.length > 1 ? parts[1].trim() : parts[0].trim();

//                             // 🏆 Agar League ka naam hai, toh pehle uska title render karein
//                             if (leagueName) {
//                                 const headerRow = document.createElement('div');
//                                 headerRow.style.cssText = `width: max-content; color: #ffcc00; font-size: 3vmin; font-weight: 900; font-family: 'Segoe UI', Arial, sans-serif; text-transform: uppercase; letter-spacing: 1px; margin-top: 1vh; margin-bottom: 0.5vh; text-shadow: 1px 1px 2px rgba(0,0,0,0.8); border-bottom: 1px solid rgba(255, 204, 0, 0.5); padding-bottom: 0.2vh;`;
//                                 headerRow.innerText = leagueName;
//                                 container.appendChild(headerRow);
//                             }

//                             // Ab Matches ko '&' se todain aur render karein
//                             let matches = matchData.split('&').map(m => m.trim()).filter(m => m.length > 0);
                            
//                             matches.forEach((matchStr) => {
//                                 let teamParts = matchStr.split(',').map(p => p.trim());
//                                 let t1Id = teamParts[0]; 
//                                 let t2Id = teamParts[1];

//                                 let defaultImg = 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg';
                                
//                                 // 🟢 NAYA FIX: ID aur Name dono se search karne ki logic
//                                 const getTeam = (query) => {
//                                     if (teamDB[query]) return teamDB[query]; // Agar number (ID) hai toh direct match
//                                     let lowerQuery = query.toLowerCase();
//                                     for (let key in teamDB) {
//                                         if (teamDB[key].name.toLowerCase() === lowerQuery) {
//                                             return teamDB[key]; // Agar naam likha hai toh db se match
//                                         }
//                                     }
//                                     return { name: query, flag: defaultImg }; // Agar DB mein nahi hai toh wahi naam dikhao (bina 'Team' word ke)
//                                 };

//                                 let t1 = getTeam(t1Id);
//                                 let t2 = getTeam(t2Id);

//                                 const row = document.createElement('div');
//                                 row.style.cssText = `display: flex; justify-content: space-between; align-items: center; background: rgba(230, 235, 230, 0.95); border-radius: 4px; padding: 0.5vh 1.5vw; box-shadow: 0 2px 4px rgba(0,0,0,0.5); width: max-content; min-width: 32vw; max-height: 4vh; overflow: hidden; margin-bottom: 0.5vh;`;

//                                 row.innerHTML = `
//                                     <div style="display: flex; align-items: center; justify-content: flex-end; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         ${t1.name} 
//                                         <img src="${t1.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-left: 1vw;">
//                                     </div>
//                                     <div style="padding: 0 1.5vw; font-size: 3vmin; font-weight: 900; color: #333; font-family: 'Courier New', monospace;">
//                                         -
//                                     </div>
//                                     <div style="display: flex; align-items: center; justify-content: flex-start; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         <img src="${t2.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-right: 1vw;"> 
//                                         ${t2.name}
//                                     </div>
//                                 `;
//                                 container.appendChild(row);
//                             });
//                         });

//                         let target = document.body || document.documentElement;
//                         if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 2000);
//         }, SCOREBOARD_MATCHES, TEAM_DB);
//     } catch(e) {}
// }

// async function applyAllOverlays(page) {
//     if(!page) return;
//     await injectBlackOverlay(page);
//     await injectOfficialWatermark(page);
//     await injectRandomPicOverlay(page);
//     await injectVideoOverlay(page);
//     await injectScoreboardOverlay(page); // SCOREBOARD ACTIVATED
// }

// // =========================================================================================
// // 🛡️ NETWORK BLOCKER & FIREWALL
// // =========================================================================================
// async function setupNetworkAdBlocker(p) {
//     if (!p) return;
//     try {
//         await p.setRequestInterception(true);
//         p.on('request', (request) => {
//             const url = request.url().toLowerCase();
//             const type = request.resourceType();

//             if (request.isNavigationRequest() && request.frame() === p.mainFrame()) {
//                 const targetUrl = request.url().toLowerCase();
//                 const adKeywords = ['popads', 'exoclick', 'adsterra', 'onclickads', 'jerkmate', 'adrevenue', 'fanduel', 'bet', 'casino'];
//                 if (adKeywords.some(keyword => targetUrl.includes(keyword))) {
//                     request.abort().catch(()=>{});
//                     return;
//                 }
//             }

//             if (url.includes('popads') || url.includes('exoclick') || url.includes('adsterra') || url.includes('onclickads') || url.includes('jerkmate') || url.includes('adrevenue') || url.includes('fanduel') || url.includes('doubleclick') || (type === 'script' && (url.includes('analytics') || url.includes('tracking') || url.includes('ad-delivery') || url.includes('pop') || url.includes('zone')))) {
//                 request.abort().catch(()=>{});
//             } else {
//                 request.continue().catch(()=>{});
//             }
//         });
//     } catch (e) {}
// }

// async function applyPreloadFirewall(p) {
//     if (!p) return;
//     try {
//         await p.evaluateOnNewDocument(() => {
//             const originalAttachShadow = Element.prototype.attachShadow;
//             Element.prototype.attachShadow = function(init) {
//                 if (init && init.mode === 'closed') init.mode = 'open'; 
//                 const shadowRoot = originalAttachShadow.call(this, init);
//                 const observer = new MutationObserver(() => {
//                     const adElements = shadowRoot.querySelectorAll('in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"], [src*="adexchangerapid"]');
//                     if (adElements.length > 0) { this.remove(); }
//                 });
//                 observer.observe(shadowRoot, { childList: true, subtree: true });
//                 return shadowRoot;
//             };
//             Element.prototype.attachShadow.toString = function() { return "function attachShadow() { [native code] }"; };
//             window.alert = function() {}; window.confirm = function() { return true; }; window.prompt = function() { return null; }; window.open = function() { return null; };
//             Object.defineProperty(window, 'onbeforeunload', { configurable: true, get: function() { return null; }, set: function() { return null; } });
//             document.addEventListener('click', (e) => {
//                 const target = e.target;
//                 if (target && (target.tagName === 'A' || target.closest('a'))) {
//                     const link = target.tagName === 'A' ? target : target.closest('a');
//                     if (link.href && !link.href.includes(window.location.hostname) && !link.href.includes('javascript')) {
//                         e.preventDefault(); e.stopPropagation(); return false;
//                     }
//                 }
//             }, true);

//             const style = document.createElement('style');
//             // FIX 1: Pichli baar wali opacity: 0 hata di taake video fullscreen ho sake
//             style.textContent = `html, body { background-color: #000000 !important; overflow: hidden !important; } in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"] { display: none !important; opacity: 0 !important; pointer-events: none !important; }`;
//             document.documentElement.appendChild(style);

//             // FIX 2: Naya URL khulte hi puri website ke upar Instant Black Shield laga di
//             if (window.self === window.top) {
//                 const observer = new MutationObserver(() => {
//                     if (document.body && !document.getElementById('instant-black-shield')) {
//                         const shield = document.createElement('div');
//                         shield.id = 'instant-black-shield';
//                         shield.style.cssText = 'position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; background-color: #000000 !important; z-index: 2147483646 !important;';
//                         document.documentElement.appendChild(shield);
//                         observer.disconnect();
//                     }
//                 });
//                 observer.observe(document.documentElement, { childList: true, subtree: true });
//             }
//         });
//     } catch (e) {}
// }

// // =========================================================================================
// // 🛡️ UI OVERLAYS
// // =========================================================================================
// async function showLoadingUI(page, title, sub) {
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return; // 🛑 Empty URL par Reconnecting/Loading spinners block kar do
//     try {
//         await page.evaluate((t, s) => {
//             if (window.self !== window.top) return;
//             let overlay = document.getElementById('smart-stream-overlay');
//             if (overlay) {
//                 const titleEl = overlay.querySelector('.stream-title');
//                 const subEl = overlay.querySelector('.stream-sub');
//                 if (titleEl) titleEl.innerHTML = t;
//                 if (subEl) subEl.innerHTML = s;
//                 overlay.style.setProperty('display', 'flex', 'important');
//                 overlay.style.setProperty('opacity', '1', 'important');
//                 overlay.style.setProperty('z-index', '2147483647', 'important');
//             } else {
//                 overlay = document.createElement('div');
//                 overlay.id = 'smart-stream-overlay';
//                 overlay.innerHTML = `
//                     <style>
//                         #smart-stream-overlay { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; background: #000000 !important; z-index: 2147483647 !important; display: flex !important; flex-direction: column !important; justify-content: center !important; align-items: center !important; color: #ffffff !important; font-family: -apple-system, BlinkMacSystemFont, sans-serif !important; pointer-events: all !important; }
//                         .stream-spinner { width: 80px; height: 80px; border: 6px solid rgba(255, 255, 255, 0.1); border-top: 6px solid #e50914; border-radius: 50%; animation: spin-overlay 1s linear infinite; margin-bottom: 25px; box-shadow: 0 0 25px rgba(229, 9, 20, 0.4); }
//                         .progress-container { width: 300px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 10px; margin-bottom: 30px; overflow: hidden; position: relative; }
//                         .progress-bar-fill { width: 100%; height: 100%; background: linear-gradient(90deg, #e50914, #ff4d4d); position: absolute; left: -100%; animation: shift-progress 2s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
//                         @keyframes spin-overlay { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
//                         @keyframes shift-progress { 0% { left: -100%; } 50% { left: 0; } 100% { left: 100%; } }
//                         .stream-title { font-size: 36px !important; font-weight: 800 !important; letter-spacing: 3px !important; margin-bottom: 15px !important; text-transform: uppercase !important; text-shadow: 0px 4px 10px rgba(0,0,0,0.8) !important; }
//                         .stream-sub { font-size: 20px !important; color: #cccccc !important; text-align: center !important; line-height: 1.6 !important; }
//                     </style>
//                     <div class="stream-spinner"></div>
//                     <div class="progress-container"><div class="progress-bar-fill"></div></div>
//                     <div class="stream-title">${t}</div>
//                     <div class="stream-sub">${s}</div>
//                 `;
//                 document.documentElement.appendChild(overlay);
//             }
//         }, title, sub);
//     } catch (e) {}
// }

// async function hideLoadingUI(page) {
//     try {
//         await page.evaluate(() => {
//             // FIX 3: Jab video ready ho jaye, toh Spinner aur Black Shield dono ko aik sath hata do
//             const overlays = document.querySelectorAll('#smart-stream-overlay, #instant-black-shield');
//             overlays.forEach(overlay => overlay.remove());
//         });
//     } catch (e) {}
// }

// function setupOBSConfig() {
//     const obsDir = path.join(os.homedir(), '.config', 'obs-studio');
//     const profilesDir = path.join(obsDir, 'basic', 'profiles', 'Untitled');
//     const scenesDir = path.join(obsDir, 'basic', 'scenes');

//     fs.mkdirSync(profilesDir, { recursive: true }); fs.mkdirSync(scenesDir, { recursive: true });

//     fs.writeFileSync(path.join(obsDir, 'global.ini'), `[General]\nLicenseAccepted=true\n[BasicWindow]\nShowAutoConfig=false\nWarned=true\n[OBSWebSocket]\nServerEnabled=true\nServerPort=4455\nServerPassword=secret\n`);
    
//     fs.writeFileSync(path.join(profilesDir, 'basic.ini'), `[General]
// Name=Untitled
// [Video]
// BaseCX=${RES_W}
// BaseCY=${RES_H}
// OutputCX=${RES_W}
// OutputCY=${RES_H}
// FPSCommon=30
// [Output]
// Mode=Advanced
// [AdvOut]
// TrackIndex=1
// RecType=Standard
// Encoder=obs_x264
// [obs_x264]
// bitrate=${BITRATE}
// keyint_sec=2
// preset=ultrafast
// profile=main
// tune=zerolatency
// `);

//     let rtmpServer = ""; let streamKey = "";
//     if (YT_KEY && YT_KEY.trim() !== '') {
//         rtmpServer = "rtmp://a.rtmp.youtube.com/live2/"; streamKey = YT_KEY.trim();
//         console.log(`[🚀] TARGET PLATFORM: YOUTUBE`);
//     } else if (FB_KEY && FB_KEY.trim() !== '') {
//         rtmpServer = "rtmps://live-api-s.facebook.com:443/rtmp/"; streamKey = FB_KEY.trim(); 
//         console.log(`[🚀] TARGET PLATFORM: FACEBOOK`);
//     } else {
//         console.log(`[❌] ERROR: Kam az kam ek Stream Key (YouTube ya Facebook) daalna zaroori hai!`);
//         process.exit(1);
//     }

//     const serviceJson = { "settings": { "server": rtmpServer, "key": streamKey }, "type": "rtmp_custom" };
//     fs.writeFileSync(path.join(profilesDir, 'service.json'), JSON.stringify(serviceJson, null, 2));

//     const sceneJson = {
//         "current_scene": "WaitingScene", "current_program_scene": "WaitingScene", "name": "Untitled",
//         "scene_order": [{"name": "WaitingScene"}, {"name": "MainScene"}],
//         "sources": [
//             { "id": "xshm_input", "name": "Screen", "settings": { "show_cursor": false } },
//             { "id": "pulse_output_capture", "name": "Audio", "settings": {} },
//             { "id": "scene", "name": "MainScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true}, {"name": "Audio", "id": 2, "visible": true} ] } },
//             { "id": "scene", "name": "WaitingScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true} ] } }
//         ]
//     };
//     fs.writeFileSync(path.join(scenesDir, 'Untitled.json'), JSON.stringify(sceneJson, null, 2));
// }

// async function forcePlayerFullscreen(p) {
//     if (!p) return;
//     try {
//         await p.evaluate(() => {
//             document.documentElement.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('overflow', 'hidden', 'important');
//             document.documentElement.style.setProperty('overflow', 'hidden', 'important');

//             let iframes = Array.from(document.querySelectorAll('iframe'));
//             let mainIframe = null; let maxScore = -1;
//             iframes.forEach(ifr => {
//                 let w = ifr.clientWidth; let h = ifr.clientHeight; let area = w * h;
//                 if (area < 5000) return; let score = area;
//                 if (ifr.hasAttribute('allowfullscreen') || ifr.hasAttribute('webkitallowfullscreen')) score += 10000000;
//                 if (h > w) score = -1;
//                 if (score > maxScore) { maxScore = score; mainIframe = ifr; }
//             });

//             if (mainIframe) {
//                 iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                 mainIframe.style.setProperty('position', 'fixed', 'important');
//                 mainIframe.style.setProperty('top', '0px', 'important');
//                 mainIframe.style.setProperty('left', '0px', 'important');
//                 mainIframe.style.setProperty('width', '100vw', 'important');
//                 mainIframe.style.setProperty('height', '100vh', 'important');
//                 mainIframe.style.setProperty('z-index', '2147483645', 'important'); 
//                 mainIframe.style.setProperty('background-color', 'black', 'important');
//                 mainIframe.style.setProperty('border', 'none', 'important');
//                 mainIframe.style.setProperty('opacity', '1', 'important');
//                 mainIframe.style.setProperty('display', 'block', 'important');
//                 mainIframe.style.setProperty('visibility', 'visible', 'important');
//             }

//             const junkClasses = '.chat, #chat, header, footer, .sidebar, .banner, .ads, [class*="overlay"]:not(#smart-stream-overlay):not(#stream-recovery-overlay):not(#sport4u-watermark):not(#sport4u-black-overlay):not(#sport4u-random-pic):not(#sport4u-video-overlay)';
//             document.querySelectorAll(junkClasses).forEach(el => { try { el.remove(); } catch(e){ el.style.setProperty('display', 'none', 'important'); } });
//         });
//     } catch(e) {}
// }

// async function waitForActiveVisualReady(p) {
//     // 🟢 Agar black screen hai toh video dhundhne ka 20s wait bypass kar do
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return true; 
    
//     if (!p) return false;
//     let readyCount = 0;
//     for (let i = 0; i < 40; i++) { // Max 20 seconds
//         try {
//             const framePromises = p.frames().map(async (frame) => {
//                 if (frame.isDetached()) return false;
//                 try {
//                     return await frame.evaluate(() => {
//                         const v = document.querySelector('video:not(#sport4u-video-overlay)');
//                         return (v && !v.paused && v.currentTime > 0);
//                     });
//                 } catch(err) { return false; }
//             });
            
//             const results = await Promise.all(framePromises);
//             const isReady = results.some(r => r === true);
            
//             if (isReady) readyCount++; else readyCount = 0;
//             if (readyCount >= 3) return true; // 3 baar tasalli karega
//         } catch(e) {}
//         await new Promise(r => setTimeout(r, 500));
//     }
//     return false;
// }

// async function triggerSmartUnmute(p) {
//     for (const frame of p.frames()) {
//         try {
//             if (frame.isDetached()) continue;
//             await frame.evaluate(() => {
//                 const potentialElements = Array.from(document.querySelectorAll('button, div, span, a, i'));
//                 potentialElements.forEach(el => {
//                     const text = (el.innerText || el.textContent || '').trim().toUpperCase();
//                     const onClickStr = (el.getAttribute('onclick') || '').toLowerCase();
//                     const matchesText = text.includes('UNMUTE') || text.includes('MUTE ME') || text.includes('STREAM UNMUTE') || text.includes('AUDIO');
//                     const matchesJS = onClickStr.includes('unmute') || onClickStr.includes('volume') || onClickStr.includes('audio');
//                     if (matchesText || matchesJS) {
//                         const rect = el.getBoundingClientRect();
//                         const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';
//                         if (isVisible) { try { el.click(); } catch(e) {} try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } catch(e) {} }
//                     }
//                 });
//                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(media => { if (media.muted) { media.muted = false; media.volume = 1.0; } });
//             }).catch(() => {});
//         } catch (e) {}
//     }
// }

// async function initializeVideo(p, startMuted) {
//     if (!p) return;
    
//     // 🔴 FIX 1: Agar YAML mein audio OFF hai, toh stream ko permanently mute kar do
//     if (!ENABLE_STREAM_AUDIO) startMuted = true;
    
//     try {
//         if (SERVER_SELECTION !== 'None') {
//             console.log(`[*] Clicking specific Server: ${SERVER_SELECTION}`);
//             let serverClicked = false; let serverAttempts = 0;
//             while (!serverClicked && serverAttempts < 10) { 
//                 serverAttempts++;
//                 try {
//                     const clickSuccess = await p.evaluate((serverName) => {
//                         const buttons = Array.from(document.querySelectorAll('button'));
//                         const targetBtn = buttons.find(b => b.innerText && b.innerText.trim().includes(serverName));
//                         if (targetBtn) { targetBtn.click(); return true; }
//                         return false;
//                     }, SERVER_SELECTION);
//                     if (clickSuccess) { serverClicked = true; await new Promise(r => setTimeout(r, 2000)); await p.bringToFront(); } 
//                     else await new Promise(r => setTimeout(r, 2000));
//                 } catch (err) { await new Promise(r => setTimeout(r, 2000)); }
//             }
//         }

//         console.log('[*] Checking if Video is Autoplaying or Needs a Play Button...');
//         let isVideoPlaying = false; let attempts = 0;

//         while (!isVideoPlaying && attempts < 15) {
//             for (const frame of p.frames()) {
//                 try {
//                     if (frame.isDetached()) continue;
//                     const autoPlayed = await frame.evaluate(() => {
//                         let playing = false;
//                         document.querySelectorAll('video:not(#sport4u-video-overlay)').forEach(v => { 
//                             if (v.clientWidth > 50) { 
//                                 // 🟢 KING1 FIX: Force Unmute & Play aggressive check
//                                 if (v.paused) {
//                                     v.muted = false;
//                                     v.volume = 1.0;
//                                     v.play().catch(()=>{}); 
//                                 }
//                                 if (!v.paused && v.currentTime > 0) {
//                                     v.muted = false; 
//                                     v.volume = 1.0; 
//                                     playing = true; 
//                                 }
//                             } 
//                         });
//                         return playing;
//                     });
//                     if (autoPlayed) { isVideoPlaying = true; break; }

//                     const playBtn = await frame.$('.jw-icon-display[aria-label="Play"], button[data-plyr="play"], .vjs-big-play-button, [class*="unmute"], .fp-play, .play-wrapper, #play-btn'); // Added generic classes
//                     if (playBtn) {
//                         const isVisible = await frame.evaluate(el => { const style = window.getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'; }, playBtn);
//                         if (isVisible) { await frame.evaluate(el => el.click(), playBtn); await new Promise(r => setTimeout(r, 3000)); isVideoPlaying = true; break; }
//                     }
//                 } catch (err) {}
//             }
//             if (!isVideoPlaying) await new Promise(r => setTimeout(r, 2000));
//             attempts++;
//         }

//         console.log('[*] Scanning for Exact Real Video Player...');
//         let targetFrame = null;
//         for (const frame of p.frames()) {
//             try { const isRealLiveStream = await frame.evaluate(() => { const vid = document.querySelector('video:not(#sport4u-video-overlay)'); return vid && vid.clientWidth > 50 && vid.clientHeight > 50; }); if (isRealLiveStream) { targetFrame = frame; break; } } catch (e) { }
//         }

//         await forcePlayerFullscreen(p);

//         await p.evaluate(() => {
//             setInterval(() => {
//                 try {
//                     let iframes = Array.from(document.querySelectorAll('iframe'));
//                     let mainIframe = iframes.find(ifr => ifr.style.width === '100vw' && ifr.style.height === '100vh');
//                     if (mainIframe) {
//                         iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                     }
//                 } catch (err) {}
//             }, 500); 
//         }).catch(() => {});


//        if(targetFrame) {
//             await targetFrame.evaluate((muteVideo, voiceChangerOn) => {
//                 window.isStreamMuted = muteVideo; 
//                 window.isVoiceChangerEnabled = voiceChangerOn;

//                 // 🎙️ ZERO-BUZZ DEEP VOICE CHANGER (Smooth Windowed Pitch + Deep Formant Shift)
//                 function applyDeepVoiceChanger(mediaEl) {
//                     if (mediaEl.dataset.voiceChanged === 'true') return;
//                     try {
//                         const AudioCtx = window.AudioContext || window.webkitAudioContext;
//                         if (!AudioCtx) return;
//                         if (!window._customAudioCtx) window._customAudioCtx = new AudioCtx();
//                         const ctx = window._customAudioCtx;
//                         if (ctx.state === 'suspended') ctx.resume();

//                         const source = ctx.createMediaElementSource(mediaEl);

//                         // 1. Sub-Rumbler Highpass (55Hz se niche ki fizool gungunahat/buzz hatane ke liye)
//                         const subClean = ctx.createBiquadFilter();
//                         subClean.type = 'highpass';
//                         subClean.frequency.value = 60;

//                         // 2. Smooth Windowed Pitch Shifter (Zero Click/Buzz using Raised-Cosine Crossfade)
//                         const sampleRate = ctx.sampleRate;
//                         const grainSize = 2048; // ~42ms zero-lag window
//                         const pitchRatio = 0.78; // 22% Deeper/Moti Aawaz (1.0 = normal, 0.78 = deep heavy voice)

//                         const pitchNode = ctx.createScriptProcessor(grainSize, 1, 1);
//                         const bufferLen = grainSize * 4;
//                         const delayBuffer = new Float32Array(bufferLen);
//                         let writeIndex = 0;
//                         let phase1 = 0;
//                         let phase2 = 0.5;
//                         const phaseStep = (1.0 - pitchRatio) / grainSize;

//                         pitchNode.onaudioprocess = function(e) {
//                             const input = e.inputBuffer.getChannelData(0);
//                             const output = e.outputBuffer.getChannelData(0);

//                             for (let i = 0; i < input.length; i++) {
//                                 delayBuffer[writeIndex] = input[i];

//                                 // Dual rotating read pointers
//                                 phase1 += phaseStep;
//                                 if (phase1 >= 1.0) phase1 -= 1.0;
//                                 if (phase1 < 0.0) phase1 += 1.0;

//                                 phase2 = phase1 + 0.5;
//                                 if (phase2 >= 1.0) phase2 -= 1.0;

//                                 const delay1 = phase1 * grainSize;
//                                 const delay2 = phase2 * grainSize;

//                                 // Linear interpolation for smooth audio reading (no metallic buzz)
//                                 let readPos1 = writeIndex - delay1;
//                                 if (readPos1 < 0) readPos1 += bufferLen;
//                                 const idx1 = Math.floor(readPos1);
//                                 const frac1 = readPos1 - idx1;
//                                 const sample1 = delayBuffer[idx1] * (1 - frac1) + delayBuffer[(idx1 + 1) % bufferLen] * frac1;

//                                 let readPos2 = writeIndex - delay2;
//                                 if (readPos2 < 0) readPos2 += bufferLen;
//                                 const idx2 = Math.floor(readPos2);
//                                 const frac2 = readPos2 - idx2;
//                                 const sample2 = delayBuffer[idx2] * (1 - frac2) + delayBuffer[(idx2 + 1) % bufferLen] * frac2;

//                                 // Smooth Hann Window Crossfade (Jump par aawaz 0 hoti hai, isliye 0% Buzz!)
//                                 const win1 = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phase1));
//                                 const win2 = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phase2));

//                                 output[i] = (sample1 * win1) + (sample2 * win2);
//                                 writeIndex = (writeIndex + 1) % bufferLen;
//                             }
//                         };

//                         // 3. Chest Resonance Boost (Aawaz mein mardana bhaari-pan laane ke liye)
//                         const chestBoost = ctx.createBiquadFilter();
//                         chestBoost.type = 'peaking';
//                         chestBoost.frequency.value = 165;
//                         chestBoost.Q.value = 1.2;
//                         chestBoost.gain.value = 5; // Clean +5dB chest warmth

//                         // 4. Vocal Formant Shift (Original commentator ki pehchan/timbre badalne ke liye)
//                         const formantCut = ctx.createBiquadFilter();
//                         formantCut.type = 'peaking';
//                         formantCut.frequency.value = 2400;
//                         formantCut.Q.value = 1.5;
//                         formantCut.gain.value = -6;

//                         // 5. Smooth High-Cut (Sharp robotic edges hatane ke liye)
//                         const highCut = ctx.createBiquadFilter();
//                         highCut.type = 'lowpass';
//                         highCut.frequency.value = 3800;

//                         // 6. Broadcast Limiter/Compressor (Aawaz phatne ya clip hone se bachane ke liye)
//                         const compressor = ctx.createDynamicsCompressor();
//                         compressor.threshold.value = -16;
//                         compressor.knee.value = 20;
//                         compressor.ratio.value = 6;
//                         compressor.attack.value = 0.003;
//                         compressor.release.value = 0.150;

//                         // Connect Full Pipeline -> Output
//                         source.connect(subClean);
//                         subClean.connect(pitchNode);
//                         pitchNode.connect(chestBoost);
//                         chestBoost.connect(formantCut);
//                         formantCut.connect(highCut);
//                         highCut.connect(compressor);
//                         compressor.connect(ctx.destination);

//                         // Memory Garbage Collection se bachane ke liye global reference save karein
//                         window._activePitchNode = pitchNode;

//                         mediaEl.dataset.voiceChanged = 'true';
//                         console.log('[🎙️] Crystal-Clear Deep Voice Changer Activated (0% Buzz, 100% Sync)');
//                     } catch (err) {}
//                 }

//                 setInterval(() => {
//                     try {
//                         const style = document.createElement('style');
//                         style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//                         document.head.appendChild(style);

//                         const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         let realVideo = null;

//                         mediaElements.forEach(media => { 
//                             media.muted = window.isStreamMuted; 
//                             media.volume = window.isStreamMuted ? 0.0 : 1.0; 
//                             if (!window.isStreamMuted) {
//                                 if (window.isVoiceChangerEnabled) {
//                                     applyDeepVoiceChanger(media);
//                                 }
//                                 if (window._customAudioCtx && window._customAudioCtx.state === 'suspended') {
//                                     window._customAudioCtx.resume().catch(()=>{});
//                                 }
//                             }
//                         });
//                         if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//                         for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//                         if (!realVideo && videos.length > 0) realVideo = videos[0];

//                         if (realVideo) { 
//                             let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//                             playerWrap.style.setProperty('position', 'fixed', 'important');
//                             playerWrap.style.setProperty('top', '0px', 'important');
//                             playerWrap.style.setProperty('left', '0px', 'important');
//                             playerWrap.style.setProperty('width', '100vw', 'important');
//                             playerWrap.style.setProperty('height', '100vh', 'important');
//                             playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//                             playerWrap.style.setProperty('background-color', 'black', 'important');
//                             playerWrap.style.setProperty('opacity', '1', 'important');
//                             playerWrap.style.setProperty('visibility', 'visible', 'important');
//                             playerWrap.style.setProperty('display', 'block', 'important');
//                             if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//                             realVideo.style.setProperty('object-fit', 'contain', 'important');
//                         }
//                     } catch(err) {}
//                 }, 500); 
//             }, startMuted, ENABLE_VOICE_CHANGER).catch(() => {});
//         }

        
//         // =================== 1 : work but very hard pitch ==============
        
//         // if(targetFrame) {
//         //     await targetFrame.evaluate((muteVideo) => {
//         //         window.isStreamMuted = muteVideo; 

//         //         // 🎙️ ZERO-LATENCY DEEP VOICE CHANGER (Moti Aawaz + Anti-Match DSP)
//         //         function applyDeepVoiceChanger(mediaEl) {
//         //             if (mediaEl.dataset.voiceChanged === 'true') return;
//         //             try {
//         //                 const AudioCtx = window.AudioContext || window.webkitAudioContext;
//         //                 if (!AudioCtx) return;
//         //                 if (!window._customAudioCtx) window._customAudioCtx = new AudioCtx();
//         //                 const ctx = window._customAudioCtx;
//         //                 if (ctx.state === 'suspended') ctx.resume();

//         //                 const source = ctx.createMediaElementSource(mediaEl);

//         //                 // 1. Real-Time Pitch Shifter (Jungle-style Dual Delay Line - 0ms Sync Lag!)
//         //                 const bufferTime = 0.080;
//         //                 const fadeTime = 0.035;
//         //                 const shiftRatio = -0.22; // -22% Pitch Drop (Moti/Bhaari Aawaz)

//         //                 const mod1 = ctx.createOscillator();
//         //                 const mod2 = ctx.createOscillator();
//         //                 const modGain1 = ctx.createGain();
//         //                 const modGain2 = ctx.createGain();
//         //                 const delay1 = ctx.createDelay(1.0);
//         //                 const delay2 = ctx.createDelay(1.0);
//         //                 const fade1 = ctx.createGain();
//         //                 const fade2 = ctx.createGain();
//         //                 const mix = ctx.createGain();

//         //                 // Sawtooth waves for continuous real-time pitch shifting without changing video speed
//         //                 const freq = 1 / (bufferTime - fadeTime);
//         //                 mod1.type = 'sawtooth';
//         //                 mod2.type = 'sawtooth';
//         //                 mod1.frequency.value = freq;
//         //                 mod2.frequency.value = freq;

//         //                 modGain1.gain.value = -shiftRatio * (bufferTime / 2);
//         //                 modGain2.gain.value = -shiftRatio * (bufferTime / 2);

//         //                 delay1.delayTime.value = bufferTime / 2;
//         //                 delay2.delayTime.value = bufferTime / 2;

//         //                 mod1.connect(modGain1);
//         //                 mod2.connect(modGain2);
//         //                 modGain1.connect(delay1.delayTime);
//         //                 modGain2.connect(delay2.delayTime);

//         //                 source.connect(delay1);
//         //                 source.connect(delay2);
//         //                 delay1.connect(fade1);
//         //                 delay2.connect(fade2);

//         //                 fade1.gain.value = 0.55;
//         //                 fade2.gain.value = 0.55;

//         //                 fade1.connect(mix);
//         //                 fade2.connect(mix);

//         //                 mod1.start(0);
//         //                 mod2.start(ctx.currentTime + (bufferTime - fadeTime) / 2);

//         //                 // 2. Heavy Bass Boost (Aawaz ko aur bhaari aur deep banane ke liye)
//         //                 const bassBoost = ctx.createBiquadFilter();
//         //                 bassBoost.type = 'lowshelf';
//         //                 bassBoost.frequency.value = 220;
//         //                 bassBoost.gain.value = 8; // +8dB Heavy Bass

//         //                 // 3. High-Cut Warmth Filter (Patli aawaz aur robotic hiss hatane ke liye)
//         //                 const highCut = ctx.createBiquadFilter();
//         //                 highCut.type = 'lowpass';
//         //                 highCut.frequency.value = 3400;

//         //                 // 4. Dynamics Compressor (Volume barabar aur clear rakhne ke liye)
//         //                 const compressor = ctx.createDynamicsCompressor();
//         //                 compressor.threshold.value = -20;
//         //                 compressor.knee.value = 30;
//         //                 compressor.ratio.value = 8;
//         //                 compressor.attack.value = 0.005;
//         //                 compressor.release.value = 0.150;

//         //                 // Connect Full Pipeline -> Output
//         //                 mix.connect(bassBoost);
//         //                 bassBoost.connect(highCut);
//         //                 highCut.connect(compressor);
//         //                 compressor.connect(ctx.destination);

//         //                 mediaEl.dataset.voiceChanged = 'true';
//         //                 console.log('[🎙️] Deep Voice Changer Activated (100% Sync Locked)');
//         //             } catch (err) {
//         //                 // Fallback: Agar CORS ki wajah se WebAudio block ho, toh micro pitch/formant lagao
//         //                 try {
//         //                     mediaEl.preservesPitch = false;
//         //                     mediaEl.mozPreservesPitch = false;
//         //                     mediaEl.webkitPreservesPitch = false;
//         //                 } catch(e) {}
//         //             }
//         //         }

//         //         setInterval(() => {
//         //             try {
//         //                 const style = document.createElement('style');
//         //                 style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//         //                 document.head.appendChild(style);

//         //                 const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//         //                 const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//         //                 let realVideo = null;

//         //                 mediaElements.forEach(media => { 
//         //                     media.muted = window.isStreamMuted; 
//         //                     media.volume = window.isStreamMuted ? 0.0 : 1.0; 
//         //                     if (!window.isStreamMuted) {
//         //                         applyDeepVoiceChanger(media);
//         //                         if (window._customAudioCtx && window._customAudioCtx.state === 'suspended') {
//         //                             window._customAudioCtx.resume().catch(()=>{});
//         //                         }
//         //                     }
//         //                 });
//         //                 if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//         //                 for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//         //                 if (!realVideo && videos.length > 0) realVideo = videos[0];

//         //                 if (realVideo) { 
//         //                     let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//         //                     playerWrap.style.setProperty('position', 'fixed', 'important');
//         //                     playerWrap.style.setProperty('top', '0px', 'important');
//         //                     playerWrap.style.setProperty('left', '0px', 'important');
//         //                     playerWrap.style.setProperty('width', '100vw', 'important');
//         //                     playerWrap.style.setProperty('height', '100vh', 'important');
//         //                     playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//         //                     playerWrap.style.setProperty('background-color', 'black', 'important');
//         //                     playerWrap.style.setProperty('opacity', '1', 'important');
//         //                     playerWrap.style.setProperty('visibility', 'visible', 'important');
//         //                     playerWrap.style.setProperty('display', 'block', 'important');
//         //                     if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//         //                     realVideo.style.setProperty('object-fit', 'contain', 'important');
//         //                 }
//         //             } catch(err) {}
//         //         }, 500); 
//         //     }, startMuted).catch(() => {});
//         // }

//     } catch (e) { }

//     // FIX: Smart Unmute tab hi chalega jab YAML mein Audio ON ho
//     if (!startMuted && ENABLE_STREAM_AUDIO) { await triggerSmartUnmute(p); await new Promise(r => setTimeout(r, 1000)); }
    
//     // INJECT ALL OVERLAYS NOW
//     await applyAllOverlays(p);
// }

// async function checkPageStatus(p) {
//     if (!p) return { status: 'DEAD' };
    
//     // 🟢 Agar empty URL hai toh isko hamesha HEALTHY declare karo taake Watchdog page ko refresh ya reload na kare
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) {
//         return { status: 'HEALTHY', currentTime: Date.now() / 1000, decodedFrames: 1000 };
//     }

//     try {
//         // Saare iframes ko ek sath check karne ki logic (Parallel Promises)
//         const framePromises = p.frames().map(async (frame) => {
//             if (frame.isDetached()) return null;
//             try {
//                 return await Promise.race([
//                     frame.evaluate(() => {
//                         const bodyText = document.body ? document.body.innerText.toLowerCase() : "";
//                         if (bodyText.includes("stream error") || bodyText.includes("stream unavailable") || bodyText.includes("404") || bodyText.includes("domain is blocked") || bodyText.includes("error: forbidden")) {
//                             return { status: 'CRITICAL_ERROR' };
//                         }
                        
//                         // Video dhundne ki ninja technique
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         for (let v of videos) {
//                             if (v.clientWidth > 10 || !v.paused) {
//                                 let frames = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : (v.webkitDecodedFrameCount || 0);
//                                 return { status: 'HEALTHY', currentTime: v.currentTime, decodedFrames: frames };
//                             }
//                         }
//                         return null;
//                     }),
//                     new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 2000))
//                 ]);
//             } catch (err) { return null; }
//         });

//         const results = await Promise.all(framePromises);
        
//         // Agar kisi ek iframe mein bhi video mil gayi toh HEALTHY return kar do
//         for (let res of results) {
//             if (res && res.status === 'CRITICAL_ERROR') return res;
//             if (res && res.status === 'HEALTHY') return res;
//         }
        
//         return { status: 'LOADING_OR_DEAD' }; 
//     } catch (e) { return { status: 'DEAD' }; }
// }
// // =========================================================================================
// // 🔄 SINGLE-SYSTEM WATCHDOG
// // =========================================================================================
// async function startWatchdog() {
//     let lastTime = -1; 
//     let lastDecodedFrames = -1; 
//     let frozenTimestamp = Date.now();
//     let ticks = 0; let setupTime = Date.now(); 
//     let isWarmup = true; const WARMUP_MS = 15000; 
//     let strikes = 0; 
//     let streamStartTime = Date.now();

//     while (true) {
//         if (!browser || !browser.isConnected()) {
//             console.log('\n[🚨] BROWSER DISCONNECTED -> RESTARTING SYSTEM');
//             return; 
//         }

//         let currentUrlStr = urlList[currentUrlIndex].url;
//         let activeStatus = await checkPageStatus(page);

//         if (phaseEndTime && Date.now() >= phaseEndTime) {
//             if (currentPhaseIndex + 1 < phases.length) {
//                 console.log(`\n[⏰] PHASE TIME UP! Switching to Next Phase...`);
//                 currentPhaseIndex++; urlList = phases[currentPhaseIndex].urls; currentUrlIndex = 0;
//                 currentUrlStr = urlList[currentUrlIndex].url;
//                 phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//                 activeStatus.status = 'PHASE_CHANGE'; 
//             } else { phaseEndTime = null; }
//         }

//         if (activeStatus.status === 'DEAD' || activeStatus.status === 'CRITICAL_ERROR' || activeStatus.status === 'LOADING_OR_DEAD') {
//             strikes++;
//             if (strikes < 5) {
//                 console.log(`[⚠️] WARNING: Stream reported ${activeStatus.status} (Strike ${strikes}/5). Verifying...`);
//                 await new Promise(r => setTimeout(r, 2000));
//                 continue; 
//             } else {
//                 activeStatus.status = 'DEAD'; 
//             }
//         } else {
//             strikes = 0; 
//         }

//         if (activeStatus.status === 'HEALTHY' && !isWarmup) {
//             let elapsedMs = Date.now() - streamStartTime;
//             let isExempted = NO_REFRESH_DOMAINS.some(domain => currentUrlStr.includes(domain));
//             if (elapsedMs > FORCE_REFRESH_MS && !isExempted) { activeStatus.status = 'FORCE_REFRESH'; }
//         }

//         if (activeStatus.status === 'HEALTHY') {
//             let isTimeStuck = (lastTime !== -1 && activeStatus.currentTime === lastTime && lastDecodedFrames === activeStatus.decodedFrames);
            
//             if (isTimeStuck) {
//                 // 🛡️ PATIENCE BOOST: 20 seconds tak buffer/freeze bardasht karega!
//                 if (Date.now() - frozenTimestamp > 20000) { activeStatus.status = 'FROZEN'; }
//             } else {
//                 lastTime = activeStatus.currentTime; 
//                 lastDecodedFrames = activeStatus.decodedFrames; 
//                 frozenTimestamp = Date.now();
                
//                 await hideLoadingUI(page); 
//                 for (const frame of page.frames()) {
//                     try { 
//                         if (!frame.isDetached()) { 
//                             frame.evaluate((audioOn) => { 
//                                 window.isStreamMuted = !audioOn; 
//                                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(m => { m.muted = !audioOn; m.volume = audioOn ? 1.0 : 0.0; }); 
//                             }, ENABLE_STREAM_AUDIO).catch(()=>{}); 
//                         } 
//                     } catch(e) {}
//                 }
//             }
//         }

//         ticks++;
//         if (ticks === 1 || ticks % 15 === 0) {
//             console.log(`\n==================================================`);
//             console.log(`[💓] STREAM HEARTBEAT: Status is ${activeStatus.status} | Time: ${activeStatus.currentTime !== undefined ? activeStatus.currentTime.toFixed(1) + 's' : 'N/A'} | Frames: ${activeStatus.decodedFrames !== undefined ? activeStatus.decodedFrames : 'N/A'}`);
//             console.log(`[▶️] CURRENTLY LIVE   : Server [${currentUrlIndex}] -> ${currentUrlStr}`);
//             console.log(`==================================================\n`);
//         }

//         if (activeStatus.status === 'FROZEN' || activeStatus.status === 'DEAD' || activeStatus.status === 'FORCE_REFRESH' || activeStatus.status === 'PHASE_CHANGE') {
            
//             strikes = 0; 
            
//             if (isWarmup && (Date.now() - setupTime < WARMUP_MS)) { 
//                 console.log(`[⏳] Ignoring ${activeStatus.status} because stream is in WARM-UP phase.`);
//                 await new Promise(r => setTimeout(r, 2000)); continue; 
//             }

//             console.log(`\n[!] ❌ WATCHDOG ACTION: ${activeStatus.status}. RELOADING PAGE...`);
//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch (e) {}

//             if (activeStatus.status !== 'PHASE_CHANGE' && activeStatus.status !== 'FORCE_REFRESH') {
//                 currentUrlIndex = (currentUrlIndex + 1) % urlList.length;
//             }
            
//             currentUrlStr = urlList[currentUrlIndex].url;

//             try { 
//                 await page.goto('about:blank'); 
//                 await showLoadingUI(page, "SWITCHING SERVER", "Connecting to a new stream...");
//             } catch(e) {}
            
//             try {
//                 await page.goto(currentUrlStr, { waitUntil: 'domcontentloaded', timeout: 60000 });
//                 await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
                
//                 await initializeVideo(page, false); 
                
//                 const activeVisualReady = await waitForActiveVisualReady(page);
//                 if (activeVisualReady) await hideLoadingUI(page);
//             } catch(e) { console.log(`[❌] Navigation Failed. Retrying next tick.`); }
            
//             setupTime = Date.now(); isWarmup = true; streamStartTime = Date.now(); 
//             lastTime = -1; lastDecodedFrames = -1; frozenTimestamp = Date.now();

//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {}
//         } 
//         await new Promise(r => setTimeout(r, 2000)); 
//     }
// }

// async function startDirectStreaming() {
//     console.log(`[*] Starting OBS Studio...`); setupOBSConfig();
//     obsProcess = spawn('obs', ['--startstreaming', '--minimize-to-tray']);
    
//     obsProcess.stdout.on('data', (data) => console.log(`[OBS]: ${data.toString().trim()}`));
//     obsProcess.stderr.on('data', (data) => {
//         const msg = data.toString().trim(); if (msg.includes('error') || msg.includes('fail')) console.log(`[OBS Error]: ${msg}`);
//     });

//     if (ENABLE_BACKGROUND_AUDIO) {
//         const bgAudiosInput = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100';
//         const audioConfigs = bgAudiosInput.split(',').map(a => a.trim()).filter(a => a.length > 0);
        
//         for (let config of audioConfigs) {
//             let parts = config.split('::');
//             let audioFile = parts[0].trim();
//             let rawVolume = parts.length > 1 ? parts[1].trim() : '100';
            
//             let tempPath = path.join(process.cwd(), audioFile);
//             if (fs.existsSync(tempPath)) {
//                 let volNumber = parseInt(rawVolume, 10); if (isNaN(volNumber)) volNumber = 100;
//                 let ffplayVolume = volNumber / 100;
//                 let aProc = spawn('ffplay', ['-nodisp', '-loop', '0', '-loglevel', 'warning', '-af', `volume=${ffplayVolume}`, tempPath]);
//                 audioProcesses.push(aProc);
//                 console.log(`[🎵] Playing Background Audio: ${audioFile} at ${volNumber}% volume`);
//             } else {
//                 console.log(`[❌] Background Audio NOT found: ${audioFile}`);
//             }
//         }
//     }

//     console.log('[*] Waiting for OBS to initialize...');
//     await new Promise(r => setTimeout(r, 6000));

//     let isObsConnected = false;
//     for (let attempt = 1; attempt <= 15; attempt++) {
//         try {
//             await Promise.race([obs.connect('ws://127.0.0.1:4455', 'secret'), new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 3000))]);
//             isObsConnected = true; console.log('[+] OBS Connected!'); break;
//         } catch (e) { await new Promise(r => setTimeout(r, 2000)); }
//     }

//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch(e){} }

// // browserArgs = [
// //         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
// //         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
// //         /* 🚨 REMOVED: '--disable-web-security' (This was triggering the fake block) */
// //         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
// //         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
// //         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2,PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies',
// //         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
// //         // 🟢 KING1 FIX: Force Chrome to use the default ALSA audio device (PulseAudio)
// //         '--alsa-output-device=default'
// //     ];

//     browserArgs = [
//         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
//         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
//         '--allow-file-access-from-files', '--disable-web-security', 
//         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
//         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
//         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2,PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies',
//         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
//         '--alsa-output-device=default'
//     ];
//     if (PROXY_ENGINE.includes('Cloudflare')) browserArgs.push('--proxy-server=socks5://127.0.0.1:40000');

//     browser = await createBrowserInstance(browserArgs); 
//     page = (await browser.pages())[0];

//     browser.on('targetcreated', async (target) => { if (target.type() === 'page') { const newPage = await target.page(); setTimeout(async () => { if (newPage && newPage !== page) { try { await newPage.close(); } catch(e) {} } }, 500); } });

//     await setupNetworkAdBlocker(page);
//     await applyPreloadFirewall(page);
//     await page.bringToFront(); 

//     try { await page.goto(urlList[currentUrlIndex].url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) {}
//     await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
//     await initializeVideo(page, false); 
    
//     const activeVisualReady = await waitForActiveVisualReady(page);
//     if (activeVisualReady) await hideLoadingUI(page); 
    
//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {} }

//     console.log(`\n[🎥] INITIAL CAPTURE STATUS: Ready to Broadcast`);
//     phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//     await startWatchdog();
// }

// async function mainLoop() {
//     await loadAllPictures(); // 🖼️ Pehle images net se download kar lo aur memory mein save kar lo
//     while (true) {
//         try { await startDirectStreaming(); } 
//         catch (error) {
//             console.error('\n[🚨] FATAL ENGINE ERROR:', error.message);
//             await cleanup();
//             await new Promise(r => setTimeout(r, 3000));
//         }
//     }
// }

// async function cleanup() {
//     try { await obs.disconnect(); } catch (e) { } 
//     if (browser) { try { await browser.close(); } catch(e) { } browser = null; }
//     if (obsProcess) { try { obsProcess.kill('SIGKILL'); } catch(e) { } obsProcess = null; }
//     if (audioProcesses && audioProcesses.length > 0) { audioProcesses.forEach(ap => { try { ap.kill('SIGKILL'); } catch(e) {} }); audioProcesses = []; }
//     try { execSync('pkill -9 obs || true', { stdio: 'ignore' }); execSync('pkill -9 chrome || true', { stdio: 'ignore' }); execSync('pkill -9 puppeteer || true', { stdio: 'ignore' }); execSync('pkill -9 ffplay || true', { stdio: 'ignore' }); } catch (e) { }
// }

// process.on('SIGINT', async () => { await cleanup(); process.exit(0); });

// const exactDurationMs = parseDurationToMs(process.env.CUSTOM_DURATION || 'None');
// if (exactDurationMs) { setTimeout(async () => { await cleanup(); process.exit(0); }, exactDurationMs); } 
// else {
//     // 🔄 SMART HANDOFF SYSTEM: Naya runner jaldi trigger hoga taake usko setup ka poora time mile
//     setTimeout(() => {
//         try {
//             const targetUrls = process.env.TARGET_URLS || 'https://sport4u.online'; 
//             const quality = process.env.STREAM_QUALITY || '110KBps (Balanced 480p)'; 
//             const server = process.env.SERVER_SELECTION || 'None';
//             const format = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
//             const blackOverlayStatus = process.env.ENABLE_BLACK_OVERLAY || 'OFF'; 
//             const blackOverlayOpacity = process.env.BLACK_OVERLAY_OPACITY || '100';
//             const streamAudioStatus = process.env.ENABLE_STREAM_AUDIO || 'ON';
//             const voiceChangerStatus = process.env.ENABLE_VOICE_CHANGER || 'OFF';
//             const bgAudioStatus = process.env.ENABLE_BACKGROUND_AUDIO || 'ON';
//             const bgAudiosInputStatus = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100'; 
//             const picOverlayStatus = process.env.ENABLE_PIC_OVERLAY || 'OFF'; 
//             const textOverlayStatus = process.env.ENABLE_TEXT_OVERLAY || 'ON';
//             const videoOverlayStatus = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
//             const watermarkIconStatus = process.env.WATERMARK_ICON || 'Football ⚽';
//             const videoPositionStatus = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
//             const videoShowStatus = process.env.VIDEO_SHOW_TIME || '10';
//             const videoHideStatus = process.env.VIDEO_HIDE_TIME || '5';
//             const scoreboardMatchesStatus = process.env.SCOREBOARD_MATCHES || 'OFF';
//             const directVideoUrlStatus = process.env.DIRECT_VIDEO_URL || 'None';
            
//             console.log("[⏳] SMART HANDOFF: Triggering new GitHub Workflow in background...");
//             const cmd = `gh workflow run main.yml -f target_urls="${targetUrls}" -f direct_video_url="${directVideoUrlStatus}" -f youtube_stream_key="${YT_KEY}" -f facebook_stream_key="${FB_KEY}" -f stream_format="${format}" -f stream_quality="${quality}" -f server_selection="${server}" -f proxy_engine="${PROXY_ENGINE}" -f enable_black_overlay="${blackOverlayStatus}" -f black_overlay_opacity="${blackOverlayOpacity}" -f enable_stream_audio="${streamAudioStatus}" -f enable_voice_changer="${voiceChangerStatus}" -f enable_background_audio="${bgAudioStatus}" -f enable_pic_overlay="${picOverlayStatus}" -f pic_urls="${PIC_URLS_INPUT}" -f enable_text_overlay="${textOverlayStatus}" -f watermark_icon="${watermarkIconStatus}" -f center_power_text="${CENTER_POWER_TEXT}" -f enable_video_overlay="${videoOverlayStatus}" -f video_overlay_position="${videoPositionStatus}" -f video_show_time="${videoShowStatus}" -f video_hide_time="${videoHideStatus}" -f background_audios="${bgAudiosInputStatus}" -f scoreboard_matches="${scoreboardMatchesStatus}" -f custom_duration="None"`;
//             execSync(cmd, { stdio: 'inherit' });
            
//             // 8 Minutes (480000ms) overlap time for new runner setup and OBS takeover
//             setTimeout(async () => { 
//                 console.log("[🔄] Handoff Time! Stopping old stream to let the new runner take over instantly.");
//                 await cleanup(); 
//                 process.exit(0); 
//             }, 480000); 
//         } catch (err) { }
//     }, 21000000); // Trigger at 5 hours 50 minutes (21000000ms)
// }

// mainLoop();





















































































































































































































































// =================== yeh below code bilkul teek hai 100% 100% ========================================
// ===================================================================================================
// ===============================================================================================





// const puppeteer = require('puppeteer-extra');
// const StealthPlugin = require('puppeteer-extra-plugin-stealth');
// puppeteer.use(StealthPlugin());

// const fs = require('fs');
// const path = require('path');
// const os = require('os');
// const { spawn, execSync } = require('child_process');
// const { OBSWebSocket } = require('obs-websocket-js'); 

// // =========================================================================================
// // 🛡️ GLOBAL CRASH PREVENTION SHIELD
// // =========================================================================================
// process.on('uncaughtException', (err) => {
//     console.error('\n========================================');
//     console.error('[💥] UNCAUGHT EXCEPTION');
//     console.error(err);
//     console.error('========================================\n');
// });

// process.on('unhandledRejection', (reason) => {
//     console.error('\n========================================');
//     console.error('[💥] UNHANDLED REJECTION');
//     console.error(reason);
//     console.error('========================================\n');
// });

// const obs = new OBSWebSocket(); 

// // =========================================================================================
// // ⏱️ BIG VARIABLE: FORCE AUTO-REFRESH TIME
// // =========================================================================================
// const FORCE_REFRESH_MINUTES = 9; 
// const FORCE_REFRESH_MS = FORCE_REFRESH_MINUTES * 60 * 1000;
// const NO_REFRESH_DOMAINS = ['youtube.com', 'facebook.com', 'streamed.pk', 'cricstreams.', 'sport4u.online', 'website-vercel-helper-d-jaja-3-2.vercel.app', 'websitestream.netlify.app'];

// // =========================================================================================
// // 🛠️ OUR CUSTOM OVERLAY ENV VARIABLES
// // =========================================================================================
// const selectedQuality = process.env.STREAM_QUALITY || 'Original (1080p Max)';
// const selectedFormat = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
// const ENABLE_BLACK_OVERLAY = process.env.ENABLE_BLACK_OVERLAY || 'OFF';
// const BLACK_OVERLAY_OPACITY = process.env.BLACK_OVERLAY_OPACITY || '100';
// const ENABLE_STREAM_AUDIO = process.env.ENABLE_STREAM_AUDIO !== 'OFF';
// const ENABLE_BACKGROUND_AUDIO = process.env.ENABLE_BACKGROUND_AUDIO === 'ON'; 
// const ENABLE_PIC_OVERLAY = process.env.ENABLE_PIC_OVERLAY === 'ON';
// const ENABLE_TEXT_OVERLAY = process.env.ENABLE_TEXT_OVERLAY === 'ON';
// const VIDEO_OVERLAY_MODE = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
// const VIDEO_OVERLAY_POSITION = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
// const VIDEO_SHOW_TIME = parseInt(process.env.VIDEO_SHOW_TIME) || 10;
// const VIDEO_HIDE_TIME = parseInt(process.env.VIDEO_HIDE_TIME) || 5;

// const WATERMARK_ICON_INPUT = process.env.WATERMARK_ICON || 'Football ⚽';
// const CENTER_POWER_TEXT = process.env.CENTER_POWER_TEXT || 'None';
// let MATCH_ICON = '⚽';
// if (WATERMARK_ICON_INPUT.includes('Cricket')) MATCH_ICON = '🏏';
// else if (WATERMARK_ICON_INPUT.includes('Both')) MATCH_ICON = '⚽ 🏏';

// const SERVER_SELECTION = process.env.SERVER_SELECTION || 'None';
// const PROXY_ENGINE = process.env.PROXY_ENGINE || 'Cloudflare WARP (Recommended)';

// const YT_KEY = process.env.YOUTUBE_KEY || '';
// const FB_KEY = process.env.FACEBOOK_KEY || '';
// const PIC_URLS_INPUT = process.env.PIC_URLS || '';

// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH UEFA NATIONS LEAGUE)
// // =========================================================================================
// // const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// // const TEAM_DB = {
// //     // --- UEFA NATIONS LEAGUE A GROUPS ---
// //     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' },
// //     3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
// //     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
// //     7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
// //     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' },
// //     11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
// //     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' },
// //     15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

// //     // --- OTHER TOP COUNTRIES ---
// //     21: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 22: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
// //     23: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 24: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
// //     25: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 26: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
// //     27: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 28: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
// //     29: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 30: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

// //     // --- CLUBS (Original Wikimedia SVGs - No Size Errors) ---
// //     51: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
// //     52: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
// //     53: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
// //     54: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
// //     55: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
// //     56: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
// //     57: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
// //     58: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
// //     59: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
// //     60: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
// //     61: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' }
// // };


// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH ALL UEFA LEAGUES A, B, C, D)
// // =========================================================================================
// const SCOREBOARD_LEAGUE = process.env.SCOREBOARD_LEAGUE || 'OFF';
// const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// const TEAM_DB = {
//     // --- UEFA LEAGUE A ---
//     // Group A1
//     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' }, 3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
//     // Group A2
//     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' }, 7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
//     // Group A3
//     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' }, 11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
//     // Group A4
//     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' }, 15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

//     // --- UEFA LEAGUE B ---
//     // Group B1
//     17: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 18: { name: 'Switzerland', flag: 'https://flagcdn.com/w40/ch.png' }, 19: { name: 'Slovenia', flag: 'https://flagcdn.com/w40/si.png' }, 20: { name: 'North Macedonia', flag: 'https://flagcdn.com/w40/mk.png' },
//     // Group B2
//     21: { name: 'Hungary', flag: 'https://flagcdn.com/w40/hu.png' }, 22: { name: 'Ukraine', flag: 'https://flagcdn.com/w40/ua.png' }, 23: { name: 'Georgia', flag: 'https://flagcdn.com/w40/ge.png' }, 24: { name: 'Northern Ireland', flag: 'https://flagcdn.com/w40/gb-nir.png' },
//     // Group B3
//     25: { name: 'Israel', flag: 'https://flagcdn.com/w40/il.png' }, 26: { name: 'Austria', flag: 'https://flagcdn.com/w40/at.png' }, 27: { name: 'Republic of Ireland', flag: 'https://flagcdn.com/w40/ie.png' }, 28: { name: 'Kosovo', flag: 'https://flagcdn.com/w40/xk.png' },
//     // Group B4
//     29: { name: 'Poland', flag: 'https://flagcdn.com/w40/pl.png' }, 30: { name: 'Bosnia and Herzegovina', flag: 'https://flagcdn.com/w40/ba.png' }, 31: { name: 'Romania', flag: 'https://flagcdn.com/w40/ro.png' }, 32: { name: 'Sweden', flag: 'https://flagcdn.com/w40/se.png' },

//     // --- UEFA LEAGUE C ---
//     // Group C1
//     33: { name: 'Albania', flag: 'https://flagcdn.com/w40/al.png' }, 34: { name: 'Finland', flag: 'https://flagcdn.com/w40/fi.png' }, 35: { name: 'Belarus', flag: 'https://flagcdn.com/w40/by.png' }, 36: { name: 'San Marino', flag: 'https://flagcdn.com/w40/sm.png' },
//     // Group C2
//     37: { name: 'Montenegro', flag: 'https://flagcdn.com/w40/me.png' }, 38: { name: 'Armenia', flag: 'https://flagcdn.com/w40/am.png' }, 39: { name: 'Cyprus', flag: 'https://flagcdn.com/w40/cy.png' }, 40: { name: 'Latvia', flag: 'https://flagcdn.com/w40/lv.png' },
//     // Group C3
//     41: { name: 'Kazakhstan', flag: 'https://flagcdn.com/w40/kz.png' }, 42: { name: 'Slovakia', flag: 'https://flagcdn.com/w40/sk.png' }, 43: { name: 'Faroe Islands', flag: 'https://flagcdn.com/w40/fo.png' }, 44: { name: 'Moldova', flag: 'https://flagcdn.com/w40/md.png' },
//     // Group C4
//     45: { name: 'Iceland', flag: 'https://flagcdn.com/w40/is.png' }, 46: { name: 'Bulgaria', flag: 'https://flagcdn.com/w40/bg.png' }, 47: { name: 'Estonia', flag: 'https://flagcdn.com/w40/ee.png' }, 48: { name: 'Luxembourg', flag: 'https://flagcdn.com/w40/lu.png' },

//     // --- UEFA LEAGUE D ---
//     // Group D1
//     49: { name: 'Malta', flag: 'https://flagcdn.com/w40/mt.png' }, 50: { name: 'Gibraltar', flag: 'https://flagcdn.com/w40/gi.png' }, 51: { name: 'Andorra', flag: 'https://flagcdn.com/w40/ad.png' },
//     // Group D2
//     52: { name: 'Lithuania', flag: 'https://flagcdn.com/w40/lt.png' }, 53: { name: 'Azerbaijan', flag: 'https://flagcdn.com/w40/az.png' }, 54: { name: 'Liechtenstein', flag: 'https://flagcdn.com/w40/li.png' },

//     // --- OTHER TOP COUNTRIES ---
//     61: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 62: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
//     63: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 64: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
//     65: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 66: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
//     67: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 68: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
//     69: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 70: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

//     // --- CLUBS ---
//     81: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
//     82: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     83: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     84: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     85: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
//     86: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     87: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     88: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
//     89: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     90: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
//     91: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' },




// // --- PREMIER LEAGUE ---
//     101: { name: 'AFC Bournemouth', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     102: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     103: { name: 'Aston Villa', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     104: { name: 'Brentford', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     105: { name: 'Brighton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     106: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     107: { name: 'Coventry City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     108: { name: 'Crystal Palace', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     109: { name: 'Everton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     110: { name: 'Fulham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     111: { name: 'Hull City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     112: { name: 'Ipswich Town', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     113: { name: 'Leeds United', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     114: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' }, 
//     115: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     116: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     117: { name: 'Newcastle', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     118: { name: 'Nott\'m Forest', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     119: { name: 'Sunderland', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     120: { name: 'Tottenham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LALIGA ---
//     121: { name: 'Athletic Club', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     122: { name: 'Atletico Madrid', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     123: { name: 'CA Osasuna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     124: { name: 'Deportivo Alaves', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     125: { name: 'Elche CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     126: { name: 'FC Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     127: { name: 'Getafe CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     128: { name: 'Levante UD', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     129: { name: 'Malaga CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     130: { name: 'Rayo Vallecano', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     131: { name: 'RC Celta', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     132: { name: 'Deportivo La Coruna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     133: { name: 'Espanyol', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     134: { name: 'Real Betis', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     135: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' },
//     136: { name: 'Racing Santander', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     137: { name: 'Real Sociedad', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     138: { name: 'Sevilla FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     139: { name: 'Valencia CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     140: { name: 'Villarreal CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- BUNDESLIGA ---
//     141: { name: 'FC Koln', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     142: { name: 'Union Berlin', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     143: { name: 'Mainz 05', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     144: { name: 'Bayer Leverkusen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     145: { name: 'Borussia Dortmund', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     146: { name: 'M\'gladbach', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     147: { name: 'Eintracht Frankfurt', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     148: { name: 'FC Augsburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     149: { name: 'FC Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' },
//     150: { name: 'Schalke 04', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     151: { name: 'Hamburger SV', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     152: { name: 'RB Leipzig', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     153: { name: 'SC Freiburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     154: { name: 'SC Paderborn', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     155: { name: 'SV Elversberg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     156: { name: 'Werder Bremen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     157: { name: 'TSG Hoffenheim', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     158: { name: 'VfB Stuttgart', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LIGUE 1 ---
//     159: { name: 'AJ Auxerre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     160: { name: 'Angers SCO', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     161: { name: 'AS Monaco', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     162: { name: 'ES Troyes', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     163: { name: 'FC Lorient', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     164: { name: 'Le Havre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     165: { name: 'Le Mans', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     166: { name: 'LOSC Lille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     167: { name: 'OGC Nice', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     168: { name: 'Marseille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     169: { name: 'Lyon', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     170: { name: 'Paris FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     171: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     172: { name: 'RC Lens', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     173: { name: 'Strasbourg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     174: { name: 'Stade Brestois', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     175: { name: 'Stade Rennais', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     176: { name: 'Toulouse FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- CRICKET (OFFICIAL COUNTRY FLAGS) ---
//     201: { name: 'Afghanistan', flag: 'https://flagcdn.com/w40/af.png' }, 202: { name: 'Australia', flag: 'https://flagcdn.com/w40/au.png' },
//     203: { name: 'Bangladesh', flag: 'https://flagcdn.com/w40/bd.png' }, 204: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' },
//     205: { name: 'India', flag: 'https://flagcdn.com/w40/in.png' }, 206: { name: 'Ireland', flag: 'https://flagcdn.com/w40/ie.png' },
//     207: { name: 'New Zealand', flag: 'https://flagcdn.com/w40/nz.png' }, 208: { name: 'Pakistan', flag: 'https://flagcdn.com/w40/pk.png' },
//     209: { name: 'South Africa', flag: 'https://flagcdn.com/w40/za.png' }, 210: { name: 'Sri Lanka', flag: 'https://flagcdn.com/w40/lk.png' },
//     211: { name: 'West Indies', flag: 'https://flagcdn.com/w40/jm.png' }, 212: { name: 'Zimbabwe', flag: 'https://flagcdn.com/w40/zw.png' },
//     213: { name: 'Canada', flag: 'https://flagcdn.com/w40/ca.png' }, 214: { name: 'Namibia', flag: 'https://flagcdn.com/w40/na.png' },
//     215: { name: 'Nepal', flag: 'https://flagcdn.com/w40/np.png' }, 216: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
//     217: { name: 'Oman', flag: 'https://flagcdn.com/w40/om.png' }, 218: { name: 'Papua New Guinea', flag: 'https://flagcdn.com/w40/pg.png' },
//     219: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 220: { name: 'UAE', flag: 'https://flagcdn.com/w40/ae.png' },
//     221: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }
// };


// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)

// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)
// // =========================================================================================
// let picSequenceData = []; // Ab sirf string nahi, objects save honge { src, duration }

// async function loadAllPictures() {
//     if (!ENABLE_PIC_OVERLAY) return;
//     picSequenceData = [];
    
//     // 1. Local Images (2 Seconds = 2000ms)
//     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
//     let seqIndex = 1;
//     while(true) {
//         let found = false;
//         for (let ext of possiblePicExts) {
//             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
//             if (fs.existsSync(tempPath)) {
//                 let extName = ext.replace('.', '');
//                 if (extName === 'jpg') extName = 'jpeg';
//                 const base64Data = fs.readFileSync(tempPath).toString('base64');
//                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
//                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
//                 found = true;
//                 break;
//             }
//         }
//         if (!found) break; 
//         seqIndex++;
//     }

//     // 2. URL Images Download (1 Second = 1000ms)
//     const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.startsWith('http'));
//     for (let i = 0; i < urls.length; i++) {
//         try {
//             console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
//             const resp = await fetch(urls[i]);
//             const arrayBuffer = await resp.arrayBuffer();
//             const base64Data = Buffer.from(arrayBuffer).toString('base64');
//             const contentType = resp.headers.get('content-type') || 'image/jpeg';
//             picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
//             console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
//         } catch(e) {
//             console.log(`[❌] Failed to download URL Pic ${i+1}: ${urls[i]}`);
//         }
//     }
// }


// // async function loadAllPictures() {
// //     if (!ENABLE_PIC_OVERLAY) return;
// //     picSequenceData = [];
    
// //     // 1. Local Images (2 Seconds = 2000ms)
// //     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
// //     let seqIndex = 1;
// //     while(true) {
// //         let found = false;
// //         for (let ext of possiblePicExts) {
// //             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
// //             if (fs.existsSync(tempPath)) {
// //                 let extName = ext.replace('.', '');
// //                 if (extName === 'jpg') extName = 'jpeg';
// //                 const base64Data = fs.readFileSync(tempPath).toString('base64');
// //                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
// //                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
// //                 found = true;
// //                 break;
// //             }
// //         }
// //         if (!found) break; 
// //         seqIndex++;
// //     }

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     // const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.length > 0);

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     const urls = PIC_URLS_INPUT.split('::').map(u => u.trim()).filter(u => u.length > 0);
    
// //     for (let i = 0; i < urls.length; i++) {
// //         try {
// //             if (urls[i].startsWith('data:image')) {
// //                 // Agar input pehle se Base64 hai, toh seedha add kar do (Download ki zaroorat nahi)
// //                 picSequenceData.push({ src: urls[i], duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded Base64 Pic ${i+1} (1s)`);
                
// //             } else if (urls[i].startsWith('http')) {
// //                 // Agar normal URL hai, toh fetch karke Base64 banalo
// //                 console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
// //                 const resp = await fetch(urls[i]);
// //                 const arrayBuffer = await resp.arrayBuffer();
// //                 const base64Data = Buffer.from(arrayBuffer).toString('base64');
// //                 const contentType = resp.headers.get('content-type') || 'image/jpeg';
                
// //                 picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
// //             }
// //         } catch(e) {
// //             console.log(`[❌] Failed to process Pic ${i+1}`);
// //         }
// //     }
// // }


// // =========================================================================================
// // 🎬 VIDEO OVERLAY PRELOAD (Base64)
// // =========================================================================================
// let videoOverlayBase64 = null;
// if (VIDEO_OVERLAY_MODE !== 'OFF') {
//     const videoOverlayPath = path.join(process.cwd(), 'video', 'video1.mp4'); 
//     if (fs.existsSync(videoOverlayPath)) {
//         const base64Data = fs.readFileSync(videoOverlayPath).toString('base64');
//         videoOverlayBase64 = `data:video/mp4;base64,${base64Data}`;
//         console.log(`[🎬] Found Video Overlay: video1.mp4 loaded into memory successfully.`);
//     } else {
//         console.log(`[🎬] Video Overlay NOT found. Skipping video overlay function.`);
//     }
// }

// let RES_W = 1920, RES_H = 1080, BITRATE = 5000;
// if (selectedQuality === '360p') { RES_W = 640; RES_H = 360; BITRATE = 800; }
// else if (selectedQuality === '480p') { RES_W = 854; RES_H = 480; BITRATE = 1500; }
// else if (selectedQuality === '720p') { RES_W = 1280; RES_H = 720; BITRATE = 3000; }
// else if (selectedQuality === '1080p') { RES_W = 1920; RES_H = 1080; BITRATE = 4500; }

// if (selectedFormat.includes('Shorts')) { let temp = RES_W; RES_W = RES_H; RES_H = temp; }
// console.log(`[🚀] Smart Engine Locked to: ${RES_W}x${RES_H} @ ${BITRATE}kbps`);

// // =========================================================================================
// // 🔄 DYNAMIC URL PARSER & PHASE SCHEDULER
// // =========================================================================================
// function parseDurationToMs(str) {
//     if (!str || str.toLowerCase() === 'none') return null;
//     let ms = 0; const hMatch = str.match(/(\d+)\s*h/i); const mMatch = str.match(/(\d+)\s*m/i);
//     if (hMatch) ms += parseInt(hMatch[1]) * 60 * 60 * 1000;
//     if (mMatch) ms += parseInt(mMatch[1]) * 60 * 1000;
//     return ms > 0 ? ms : null;
// }

// let rawUrls = (process.env.TARGET_URLS || '').trim();
// let IS_EMPTY_URL = false; // 🟢 Naya flag

// // Agar input empty hai ya kisi ne "None" likha hai
// if (rawUrls === '' || rawUrls.toLowerCase() === 'none') {
//     rawUrls = 'about:blank::None'; // Black blank page set karega
//     IS_EMPTY_URL = true; // 🟢 Flag ON kar diya
// }

// let phases = [];
// rawUrls.split('|').forEach(phaseStr => {
//     let parts = phaseStr.split('::');
//     let urlsPart = parts[0].trim();
//     let durationPart = parts.length > 1 ? parts[1].trim() : 'None';
    
//     let phaseUrls = urlsPart.split(',').map(u => {
//     let trimmed = u.trim();
//     let hangThreshold = 8000; 
//     if (trimmed.startsWith('!')) { hangThreshold = 20000; trimmed = trimmed.substring(1); }
//     // 🟢 UPDATE: Agar 'about:blank' hai toh uske aage https:// mat lagao
//     if (!trimmed.startsWith('http') && trimmed !== 'about:blank') trimmed = 'https://' + trimmed;
//     return { url: trimmed, hangTime: hangThreshold };
// }).filter(u => u.url !== 'https://');
    
//     if (phaseUrls.length > 0) {
//         phases.push({ urls: phaseUrls, durationStr: durationPart, durationMs: parseDurationToMs(durationPart) });
//     }
// });

// if (phases.length === 0) {
//     phases.push({ urls: [{ url: 'https://dadocric.st/player.php?id=starsp3&v=m', hangTime: 8000 }], durationStr: 'None', durationMs: null });
// }

// const DIRECT_VIDEO_URL = process.env.DIRECT_VIDEO_URL || 'None';

// let currentPhaseIndex = 0;
// let urlList = phases[currentPhaseIndex].urls;
// let currentUrlIndex = 0;
// let phaseEndTime = null;

// // =========================================================================================
// // 🎬 LOCAL VIDEO BROADCAST LOGIC (Overwrites Target URLs if video is downloaded)
// // =========================================================================================
// const localVideoPath = path.join(process.cwd(), 'live_video.mp4');
// if (fs.existsSync(localVideoPath)) {
//     console.log(`\n[🎥] LOCAL VIDEO DETECTED! Switching to Zero-Lag Local Player...`);
    
//     const htmlContent = `
//     <html style="margin:0; padding:0; background:black; overflow:hidden;">
//     <head><title>Live Video Player</title></head>
//     <body style="margin:0; padding:0; background:black; overflow:hidden; display:flex; justify-content:center; align-items:center; height:100vh;">
//         <video id="mainVideo" src="file://${localVideoPath.replace(/\\/g, '/')}" autoplay loop playsinline style="width:100vw; height:100vh; object-fit:contain; border:none;"></video>
//         <script>
//             const v = document.getElementById('mainVideo');
//             v.volume = 1.0;
//             v.muted = false;
//             v.play().catch(e => console.log('Autoplay blocked...'));
//         </script>
//     </body>
//     </html>`;
    
//     const htmlPath = path.join(process.cwd(), 'player.html');
//     fs.writeFileSync(htmlPath, htmlContent);
    
//     phases = [{
//         urls: [{ url: 'file://' + htmlPath.replace(/\\/g, '/'), hangTime: 8000 }],
//         durationStr: 'None',
//         durationMs: null
//     }];
//     currentPhaseIndex = 0;
//     urlList = phases[currentPhaseIndex].urls;
//     currentUrlIndex = 0;
//     IS_EMPTY_URL = true; // Stop watchdog refresh for local file
//     console.log(`[🚀] Local Player Locked & Ready: ${urlList[0].url}\n`);
// } else {
//     console.log(`\n[📅] TOTAL SCHEDULED MATCHES/PHASES: ${phases.length}`);
//     phases.forEach((p, i) => console.log(`  -> Phase ${i + 1}: ${p.urls.length} URLs | Duration: ${p.durationStr}`));
// }

// // Single System Variables
// let browserArgs = [];
// let browser = null; 
// let page = null;
// let obsProcess = null; let audioProcesses = [];

// async function createBrowserInstance(args) {
//     return await puppeteer.launch({
//         headless: false, 
//         defaultViewport: { width: RES_W, height: RES_H },
//         ignoreDefaultArgs: ['--enable-automation'], 
//         args: args
//     });
// }

// // =========================================================================================
// // 🛡️ OVERLAYS (Restored to Original)
// // =========================================================================================
// async function injectBlackOverlay(page) {
//     if (!page || ENABLE_BLACK_OVERLAY === 'OFF') return;
//     try {
//         await page.evaluate((overlayMode, opacityVal) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-black-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-black-overlay';
                        
//                         let rawOpacity = parseInt(opacityVal);
//                         let mainOpacity = rawOpacity > 100 ? 1 : (rawOpacity / 100);
//                         let baseCss = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; pointer-events: none !important; z-index: 2147483646 !important; opacity: ${mainOpacity} !important;`;
                        
//                         if (overlayMode.includes('Borders')) {
//                             container.style.cssText = baseCss;
//                             const topBlock = document.createElement('div'); topBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 40% !important; background-color: #000000 !important;`;
//                             const bottomBlock = document.createElement('div'); bottomBlock.style.cssText = `position: absolute !important; bottom: 0 !important; left: 0 !important; width: 100% !important; height: 30% !important; background-color: #000000 !important;`;
//                             const leftBlock = document.createElement('div'); leftBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 20% !important; height: 100% !important; background-color: #000000 !important;`;
//                             const rightBlock = document.createElement('div'); rightBlock.style.cssText = `position: absolute !important; top: 0 !important; right: 0 !important; width: 40% !important; height: 100% !important; background-color: #000000 !important;`;
//                             container.appendChild(topBlock); container.appendChild(bottomBlock); container.appendChild(leftBlock); container.appendChild(rightBlock);
//                         } else if (overlayMode.includes('Full Black')) { 
//                             container.style.cssText = baseCss + `background-color: #000000 !important;`; 
//                         } else if (overlayMode.includes('Tiny Holes')) { 
//                             let holeSize = 1;
//                             let extraDim = 0;
                            
//                             // Agar 100% se zyada ho, toh holes shrink honge aur overall shade dark hoga
//                             if (rawOpacity > 100) {
//                                 holeSize = Math.max(0.1, 1 - ((rawOpacity - 100) / 100)); // Shrinks hole physical size
//                                 extraDim = Math.min(1, (rawOpacity - 100) / 100);         // Increases background darkness
//                             }
                            
//                             // Updated Tiny Holes Pattern
//                             container.style.cssText = baseCss + `background-image: radial-gradient(circle, transparent ${holeSize}px, #000000 ${holeSize + 0.5}px) !important; background-size: 6px 6px !important; background-color: rgba(0, 0, 0, ${extraDim}) !important;`; 
                            
//                             // Aggressive Dimmer for 100+ Opacity
//                             if (rawOpacity > 100) {
//                                 const darkBlanket = document.createElement('div');
//                                 darkBlanket.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 100% !important; background-color: rgba(0, 0, 0, ${extraDim * 0.7}) !important; pointer-events: none !important; border: none !important; z-index: 1 !important;`;
//                                 container.appendChild(darkBlanket);
//                             }
//                         }
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, ENABLE_BLACK_OVERLAY, BLACK_OVERLAY_OPACITY);
//     } catch (e) {}
// }

// async function injectOfficialWatermark(page) {
//      if (!page || !ENABLE_TEXT_OVERLAY) return;
//      try {
//         await page.evaluate((icon, powerText) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-watermark')) {
//                         const overlay = document.createElement('div'); overlay.id = 'sport4u-watermark';

//                         let powerTextHTML = '';
//                         if (powerText && powerText.toLowerCase() !== 'none' && powerText.trim() !== '') {
//                             powerTextHTML = `
//                                 <div style="
//                                     display: inline-block;
//                                     font-size: 5.5vmin; 
//                                     font-weight: 900; 
//                                     text-transform: uppercase;
//                                     letter-spacing: 3px;
//                                     margin-bottom: 2vh;
//                                     padding: 1.2vh 4vw;
//                                     border-radius: 12px;
//                                     color: #ffffff; /* Solid White Text for 100% visibility */
//                                     text-shadow: 2px 2px 4px rgba(0,0,0,1), 0 0 15px rgba(255,255,255,0.6);
//                                     /* Box ka background jo color change karega */
//                                     background: linear-gradient(90deg, rgba(229, 9, 20, 0.85), rgba(255, 115, 0, 0.85), rgba(122, 0, 255, 0.85), rgba(229, 9, 20, 0.85));
//                                     background-size: 200% auto;
//                                     border: 2px solid rgba(255, 255, 255, 0.5);
//                                     box-shadow: 0 10px 25px rgba(0, 0, 0, 0.9), 0 0 25px rgba(255, 115, 0, 0.6);
//                                     animation: bgBoxShift 3s linear infinite, floatPulse 4s ease-in-out infinite;
//                                 ">
//                                     ${powerText}
//                                 </div>
//                             `;
//                         }

//                         overlay.innerHTML = `
//                             <div style="
//                                 font-size: 3.5vmin; 
//                                 margin-top: 2vh; 
//                                 color: #dddddd; 
//                                 text-shadow: 1px 1px 2px #000; 
//                                 text-align: center;
//                                 padding: 3vh;
//                                 border-radius: 15px;
//                                 background: linear-gradient(270deg, #1a0b1c, #0d1a26, #1c110a, #0a1c13, #1c0a0a);
//                                 background-size: 800% 800%;
//                                 animation: moveBg 12s ease infinite, colorShift 120s linear infinite;
//                             ">
//                                 ${powerTextHTML}

                                
                                
//                                 <div style="
//                                     display: flex;
//                                     justify-content: flex-end;
//                                     padding-right: 4%;
//                                     margin-top: 1.6vh;
//                                 ">
//                                     <div style="
//                                         display: inline-flex;
//                                         align-items: center;
//                                         gap: 6px;
//                                         background: linear-gradient(180deg, #0f3d29 0%, #061f14 100%);
//                                         border: 1.5px solid #d4af37;
//                                         color: #f3d478;
//                                         font-family: 'Georgia', serif;
//                                         font-weight: 700;
//                                         font-size: 2vmin;
//                                         letter-spacing: 1px;
//                                         padding: 0.5vh 2.2vw;
//                                         border-radius: 50px;
//                                         box-shadow: 0 4px 14px rgba(0, 0, 0, 0.7), 0 0 12px rgba(46, 204, 113, 0.25);
//                                     ">
//                                         TRUSTED & VERIFIED <span style="color: #4ade80; font-family: sans-serif; font-weight: 900;">✔</span>
//                                     </div>
//                                 </div>
//                             </div>

//                             <style>
//                                 @keyframes moveBg { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
//                                 @keyframes colorShift { 0% { filter: hue-rotate(0deg); } 100% { filter: hue-rotate(3600deg); } }
                                
//                                 /* Box Background Animation */
//                                 @keyframes bgBoxShift { to { background-position: 200% center; } }
                                
//                                 /* Floating and Pulsing Animation */
//                                 @keyframes floatPulse { 
//                                     0%, 100% { transform: translateY(0px) scale(1); box-shadow: 0 10px 25px rgba(0,0,0,0.9), 0 0 25px rgba(255, 115, 0, 0.6); } 
//                                     50% { transform: translateY(-8px) scale(1.03); box-shadow: 0 15px 35px rgba(0,0,0,1), 0 0 40px rgba(122, 0, 255, 0.8); } 
//                                 }
//                             </style>
//                         `;
                        
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important; background-color: rgba(0, 0, 0, 0.70) !important; color: #ffffff !important; padding: 1vh 2vw !important; font-family: 'Segoe UI', Arial, sans-serif !important; font-size: 4vmin !important; font-weight: bold !important; text-align: center !important; border-top: 0.3vmin solid #e50914 !important; border-bottom: 0.3vmin solid #e50914 !important; width: 100vw !important; height: auto !important; max-height: none !important; overflow: visible !important; box-sizing: border-box !important; display: flex !important; flex-direction: column !important; justify-content: flex-start !important; align-items: center !important; pointer-events: none !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, MATCH_ICON, CENTER_POWER_TEXT); 
//     } catch (e) {}
// }

// async function injectRandomPicOverlay(page) {
//     if (!page || !ENABLE_PIC_OVERLAY || picSequenceData.length === 0) return;
//     try {
//         await page.evaluate((picArray) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-random-pic')) {
//                         const overlay = document.createElement('img'); overlay.id = 'sport4u-random-pic';
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; object-fit: contain !important; z-index: 2147483647 !important; pointer-events: none !important; display: none !important; background-color: transparent !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
                        
//                         function triggerRandomShow() {
//                             if (!document.getElementById('sport4u-random-pic')) return; 
//                             const nextShowDelay = Math.floor(Math.random() * (15000 - 5000 + 1)) + 5000;
//                             setTimeout(() => {
//                                 const img = document.getElementById('sport4u-random-pic');
//                                 if (img) {
//                                     img.style.setProperty('display', 'block', 'important');
//                                     let currentSeqIndex = 0; 
//                                     img.src = picArray[currentSeqIndex].src; 
                                    
//                                     function showNext() {
//                                         currentSeqIndex++;
//                                         if(currentSeqIndex >= picArray.length) { 
//                                             img.style.setProperty('display', 'none', 'important'); 
//                                             triggerRandomShow(); 
//                                         } else { 
//                                             img.src = picArray[currentSeqIndex].src; 
//                                             setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                         }
//                                     }
//                                     setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                 }
//                             }, nextShowDelay);
//                         }
//                         triggerRandomShow();
//                     }
//                 } catch(e) {}
//             }, 2000); 
//         }, picSequenceData);
//     } catch (e) {}
// }

// async function injectVideoOverlay(page) {
//     if (!page || !videoOverlayBase64 || VIDEO_OVERLAY_MODE === 'OFF') return;
//     try {
//         await page.evaluate((base64Video, mode, position, showSecs, hideSecs) => {
//             let videoState = 'waiting'; 
//             let secondsCounter = 0;
//             setInterval(() => {
//                 try {
//                     let vid = document.getElementById('sport4u-video-overlay');
//                     if (!vid) {
//                         vid = document.createElement('video');
//                         vid.id = 'sport4u-video-overlay'; vid.src = base64Video; vid.muted = true; vid.playsInline = true; vid.loop = true;
                        
//                         // Smart Positioning System
//                         let posCss = '';
//                         if (position === 'Top Left') posCss = 'top: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Top Right') posCss = 'top: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Top Center') posCss = 'top: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
//                         else if (position === 'Middle Center') posCss = 'top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;';
//                         else if (position === 'Bottom Left') posCss = 'bottom: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Bottom Right') posCss = 'bottom: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Bottom Center') posCss = 'bottom: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
                        
//                         vid.style.cssText = `position: fixed !important; width: 25vw !important; z-index: 2147483648 !important; pointer-events: none !important; background-color: transparent !important; transition: opacity 1s ease-in-out !important; border-radius: 12px !important; box-shadow: 0px 10px 30px rgba(0,0,0,0.8) !important; opacity: 0 !important; ${posCss}`;
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(vid);
                        
//                         if (mode.includes('Always ON')) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.play().catch(()=>{}); 
//                         }
//                         videoState = 'waiting'; secondsCounter = 0;
//                     }
//                     if (mode.includes('Always ON')) { if (vid.paused) vid.play().catch(()=>{}); return; }
                    
//                     if (videoState === 'waiting') {
//                         secondsCounter++;
//                         if (secondsCounter >= hideSecs) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.currentTime = 0; 
//                             vid.play().catch(()=>{}); 
//                             videoState = 'playing'; 
//                             secondsCounter = 0; 
//                         }
//                     } else if (videoState === 'playing') {
//                         secondsCounter++;
//                         if (secondsCounter >= showSecs) { 
//                             vid.style.setProperty('opacity', '0', 'important'); 
//                             vid.pause(); 
//                             videoState = 'waiting'; 
//                             secondsCounter = 0; 
//                         }
//                     }
//                 } catch(e) {}
//             }, 1000); 
// }, videoOverlayBase64, VIDEO_OVERLAY_MODE, VIDEO_OVERLAY_POSITION, VIDEO_SHOW_TIME, VIDEO_HIDE_TIME);
//     } catch (e) {}
// }

// async function injectScoreboardOverlay(page) {
//     if (!page || SCOREBOARD_MATCHES === 'OFF' || SCOREBOARD_MATCHES.trim() === '') return;
//     try {
//         await page.evaluate((matchesStr, teamDB) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-scoreboard-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-scoreboard-overlay';
                        
//                         // Bottom 30% Fixed Container
//                         container.style.cssText = `position: fixed !important; bottom: 0 !important; left: 0 !important; width: 100vw !important; height: 35vh !important; pointer-events: none !important; z-index: 2147483648 !important; background: rgba(0, 0, 0, 0.75) !important; padding: 1.5vh 2vw !important; box-sizing: border-box !important; border-top: 2px solid #e50914 !important; display: flex !important; flex-direction: column !important; flex-wrap: wrap !important; align-content: flex-start !important; gap: 0.5vh 3vw !important;`;

//                         // Pura text pehle '|' se todain taake Leagues alag ho jayein
//                         let leagueGroups = matchesStr.split('|').map(g => g.trim()).filter(g => g.length > 0);

//                         leagueGroups.forEach((group) => {
//                             // Har group ko '=' se todain taake League Name aur Matches alag hon
//                             let parts = group.split('=');
//                             let leagueName = parts.length > 1 ? parts[0].trim() : '';
//                             let matchData = parts.length > 1 ? parts[1].trim() : parts[0].trim();

//                             // 🏆 Agar League ka naam hai, toh pehle uska title render karein
//                             if (leagueName) {
//                                 const headerRow = document.createElement('div');
//                                 headerRow.style.cssText = `width: max-content; color: #ffcc00; font-size: 3vmin; font-weight: 900; font-family: 'Segoe UI', Arial, sans-serif; text-transform: uppercase; letter-spacing: 1px; margin-top: 1vh; margin-bottom: 0.5vh; text-shadow: 1px 1px 2px rgba(0,0,0,0.8); border-bottom: 1px solid rgba(255, 204, 0, 0.5); padding-bottom: 0.2vh;`;
//                                 headerRow.innerText = leagueName;
//                                 container.appendChild(headerRow);
//                             }

//                             // Ab Matches ko '&' se todain aur render karein
//                             let matches = matchData.split('&').map(m => m.trim()).filter(m => m.length > 0);
                            
//                             matches.forEach((matchStr) => {
//                                 let teamParts = matchStr.split(',').map(p => p.trim());
//                                 let t1Id = teamParts[0]; 
//                                 let t2Id = teamParts[1];

//                                 let defaultImg = 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg';
                                
//                                 // 🟢 NAYA FIX: ID aur Name dono se search karne ki logic
//                                 const getTeam = (query) => {
//                                     if (teamDB[query]) return teamDB[query]; // Agar number (ID) hai toh direct match
//                                     let lowerQuery = query.toLowerCase();
//                                     for (let key in teamDB) {
//                                         if (teamDB[key].name.toLowerCase() === lowerQuery) {
//                                             return teamDB[key]; // Agar naam likha hai toh db se match
//                                         }
//                                     }
//                                     return { name: query, flag: defaultImg }; // Agar DB mein nahi hai toh wahi naam dikhao (bina 'Team' word ke)
//                                 };

//                                 let t1 = getTeam(t1Id);
//                                 let t2 = getTeam(t2Id);

//                                 const row = document.createElement('div');
//                                 row.style.cssText = `display: flex; justify-content: space-between; align-items: center; background: rgba(230, 235, 230, 0.95); border-radius: 4px; padding: 0.5vh 1.5vw; box-shadow: 0 2px 4px rgba(0,0,0,0.5); width: max-content; min-width: 32vw; max-height: 4vh; overflow: hidden; margin-bottom: 0.5vh;`;

//                                 row.innerHTML = `
//                                     <div style="display: flex; align-items: center; justify-content: flex-end; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         ${t1.name} 
//                                         <img src="${t1.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-left: 1vw;">
//                                     </div>
//                                     <div style="padding: 0 1.5vw; font-size: 3vmin; font-weight: 900; color: #333; font-family: 'Courier New', monospace;">
//                                         -
//                                     </div>
//                                     <div style="display: flex; align-items: center; justify-content: flex-start; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         <img src="${t2.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-right: 1vw;"> 
//                                         ${t2.name}
//                                     </div>
//                                 `;
//                                 container.appendChild(row);
//                             });
//                         });

//                         let target = document.body || document.documentElement;
//                         if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 2000);
//         }, SCOREBOARD_MATCHES, TEAM_DB);
//     } catch(e) {}
// }

// async function applyAllOverlays(page) {
//     if(!page) return;
//     await injectBlackOverlay(page);
//     await injectOfficialWatermark(page);
//     await injectRandomPicOverlay(page);
//     await injectVideoOverlay(page);
//     await injectScoreboardOverlay(page); // SCOREBOARD ACTIVATED
// }

// // =========================================================================================
// // 🛡️ NETWORK BLOCKER & FIREWALL
// // =========================================================================================
// async function setupNetworkAdBlocker(p) {
//     if (!p) return;
//     try {
//         await p.setRequestInterception(true);
//         p.on('request', (request) => {
//             const url = request.url().toLowerCase();
//             const type = request.resourceType();

//             if (request.isNavigationRequest() && request.frame() === p.mainFrame()) {
//                 const targetUrl = request.url().toLowerCase();
//                 const adKeywords = ['popads', 'exoclick', 'adsterra', 'onclickads', 'jerkmate', 'adrevenue', 'fanduel', 'bet', 'casino'];
//                 if (adKeywords.some(keyword => targetUrl.includes(keyword))) {
//                     request.abort().catch(()=>{});
//                     return;
//                 }
//             }

//             if (url.includes('popads') || url.includes('exoclick') || url.includes('adsterra') || url.includes('onclickads') || url.includes('jerkmate') || url.includes('adrevenue') || url.includes('fanduel') || url.includes('doubleclick') || (type === 'script' && (url.includes('analytics') || url.includes('tracking') || url.includes('ad-delivery') || url.includes('pop') || url.includes('zone')))) {
//                 request.abort().catch(()=>{});
//             } else {
//                 request.continue().catch(()=>{});
//             }
//         });
//     } catch (e) {}
// }

// async function applyPreloadFirewall(p) {
//     if (!p) return;
//     try {
//         await p.evaluateOnNewDocument(() => {
//             const originalAttachShadow = Element.prototype.attachShadow;
//             Element.prototype.attachShadow = function(init) {
//                 if (init && init.mode === 'closed') init.mode = 'open'; 
//                 const shadowRoot = originalAttachShadow.call(this, init);
//                 const observer = new MutationObserver(() => {
//                     const adElements = shadowRoot.querySelectorAll('in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"], [src*="adexchangerapid"]');
//                     if (adElements.length > 0) { this.remove(); }
//                 });
//                 observer.observe(shadowRoot, { childList: true, subtree: true });
//                 return shadowRoot;
//             };
//             Element.prototype.attachShadow.toString = function() { return "function attachShadow() { [native code] }"; };
//             window.alert = function() {}; window.confirm = function() { return true; }; window.prompt = function() { return null; }; window.open = function() { return null; };
//             Object.defineProperty(window, 'onbeforeunload', { configurable: true, get: function() { return null; }, set: function() { return null; } });
//             document.addEventListener('click', (e) => {
//                 const target = e.target;
//                 if (target && (target.tagName === 'A' || target.closest('a'))) {
//                     const link = target.tagName === 'A' ? target : target.closest('a');
//                     if (link.href && !link.href.includes(window.location.hostname) && !link.href.includes('javascript')) {
//                         e.preventDefault(); e.stopPropagation(); return false;
//                     }
//                 }
//             }, true);

//             const style = document.createElement('style');
//             // FIX 1: Pichli baar wali opacity: 0 hata di taake video fullscreen ho sake
//             style.textContent = `html, body { background-color: #000000 !important; overflow: hidden !important; } in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"] { display: none !important; opacity: 0 !important; pointer-events: none !important; }`;
//             document.documentElement.appendChild(style);

//             // FIX 2: Naya URL khulte hi puri website ke upar Instant Black Shield laga di
//             if (window.self === window.top) {
//                 const observer = new MutationObserver(() => {
//                     if (document.body && !document.getElementById('instant-black-shield')) {
//                         const shield = document.createElement('div');
//                         shield.id = 'instant-black-shield';
//                         shield.style.cssText = 'position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; background-color: #000000 !important; z-index: 2147483646 !important;';
//                         document.documentElement.appendChild(shield);
//                         observer.disconnect();
//                     }
//                 });
//                 observer.observe(document.documentElement, { childList: true, subtree: true });
//             }
//         });
//     } catch (e) {}
// }

// // =========================================================================================
// // 🛡️ UI OVERLAYS
// // =========================================================================================
// async function showLoadingUI(page, title, sub) {
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return; // 🛑 Empty URL par Reconnecting/Loading spinners block kar do
//     try {
//         await page.evaluate((t, s) => {
//             if (window.self !== window.top) return;
//             let overlay = document.getElementById('smart-stream-overlay');
//             if (overlay) {
//                 const titleEl = overlay.querySelector('.stream-title');
//                 const subEl = overlay.querySelector('.stream-sub');
//                 if (titleEl) titleEl.innerHTML = t;
//                 if (subEl) subEl.innerHTML = s;
//                 overlay.style.setProperty('display', 'flex', 'important');
//                 overlay.style.setProperty('opacity', '1', 'important');
//                 overlay.style.setProperty('z-index', '2147483647', 'important');
//             } else {
//                 overlay = document.createElement('div');
//                 overlay.id = 'smart-stream-overlay';
//                 overlay.innerHTML = `
//                     <style>
//                         #smart-stream-overlay { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; background: #000000 !important; z-index: 2147483647 !important; display: flex !important; flex-direction: column !important; justify-content: center !important; align-items: center !important; color: #ffffff !important; font-family: -apple-system, BlinkMacSystemFont, sans-serif !important; pointer-events: all !important; }
//                         .stream-spinner { width: 80px; height: 80px; border: 6px solid rgba(255, 255, 255, 0.1); border-top: 6px solid #e50914; border-radius: 50%; animation: spin-overlay 1s linear infinite; margin-bottom: 25px; box-shadow: 0 0 25px rgba(229, 9, 20, 0.4); }
//                         .progress-container { width: 300px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 10px; margin-bottom: 30px; overflow: hidden; position: relative; }
//                         .progress-bar-fill { width: 100%; height: 100%; background: linear-gradient(90deg, #e50914, #ff4d4d); position: absolute; left: -100%; animation: shift-progress 2s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
//                         @keyframes spin-overlay { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
//                         @keyframes shift-progress { 0% { left: -100%; } 50% { left: 0; } 100% { left: 100%; } }
//                         .stream-title { font-size: 36px !important; font-weight: 800 !important; letter-spacing: 3px !important; margin-bottom: 15px !important; text-transform: uppercase !important; text-shadow: 0px 4px 10px rgba(0,0,0,0.8) !important; }
//                         .stream-sub { font-size: 20px !important; color: #cccccc !important; text-align: center !important; line-height: 1.6 !important; }
//                     </style>
//                     <div class="stream-spinner"></div>
//                     <div class="progress-container"><div class="progress-bar-fill"></div></div>
//                     <div class="stream-title">${t}</div>
//                     <div class="stream-sub">${s}</div>
//                 `;
//                 document.documentElement.appendChild(overlay);
//             }
//         }, title, sub);
//     } catch (e) {}
// }

// async function hideLoadingUI(page) {
//     try {
//         await page.evaluate(() => {
//             // FIX 3: Jab video ready ho jaye, toh Spinner aur Black Shield dono ko aik sath hata do
//             const overlays = document.querySelectorAll('#smart-stream-overlay, #instant-black-shield');
//             overlays.forEach(overlay => overlay.remove());
//         });
//     } catch (e) {}
// }

// function setupOBSConfig() {
//     const obsDir = path.join(os.homedir(), '.config', 'obs-studio');
//     const profilesDir = path.join(obsDir, 'basic', 'profiles', 'Untitled');
//     const scenesDir = path.join(obsDir, 'basic', 'scenes');

//     fs.mkdirSync(profilesDir, { recursive: true }); fs.mkdirSync(scenesDir, { recursive: true });

//     fs.writeFileSync(path.join(obsDir, 'global.ini'), `[General]\nLicenseAccepted=true\n[BasicWindow]\nShowAutoConfig=false\nWarned=true\n[OBSWebSocket]\nServerEnabled=true\nServerPort=4455\nServerPassword=secret\n`);
    
//     fs.writeFileSync(path.join(profilesDir, 'basic.ini'), `[General]
// Name=Untitled
// [Video]
// BaseCX=${RES_W}
// BaseCY=${RES_H}
// OutputCX=${RES_W}
// OutputCY=${RES_H}
// FPSCommon=30
// [Output]
// Mode=Advanced
// [AdvOut]
// TrackIndex=1
// RecType=Standard
// Encoder=obs_x264
// [obs_x264]
// bitrate=${BITRATE}
// keyint_sec=2
// preset=ultrafast
// profile=main
// tune=zerolatency
// `);

//     let rtmpServer = ""; let streamKey = "";
//     if (YT_KEY && YT_KEY.trim() !== '') {
//         rtmpServer = "rtmp://a.rtmp.youtube.com/live2/"; streamKey = YT_KEY.trim();
//         console.log(`[🚀] TARGET PLATFORM: YOUTUBE`);
//     } else if (FB_KEY && FB_KEY.trim() !== '') {
//         rtmpServer = "rtmps://live-api-s.facebook.com:443/rtmp/"; streamKey = FB_KEY.trim(); 
//         console.log(`[🚀] TARGET PLATFORM: FACEBOOK`);
//     } else {
//         console.log(`[❌] ERROR: Kam az kam ek Stream Key (YouTube ya Facebook) daalna zaroori hai!`);
//         process.exit(1);
//     }

//     const serviceJson = { "settings": { "server": rtmpServer, "key": streamKey }, "type": "rtmp_custom" };
//     fs.writeFileSync(path.join(profilesDir, 'service.json'), JSON.stringify(serviceJson, null, 2));

//     const sceneJson = {
//         "current_scene": "WaitingScene", "current_program_scene": "WaitingScene", "name": "Untitled",
//         "scene_order": [{"name": "WaitingScene"}, {"name": "MainScene"}],
//         "sources": [
//             { "id": "xshm_input", "name": "Screen", "settings": { "show_cursor": false } },
//             { "id": "pulse_output_capture", "name": "Audio", "settings": {} },
//             { "id": "scene", "name": "MainScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true}, {"name": "Audio", "id": 2, "visible": true} ] } },
//             { "id": "scene", "name": "WaitingScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true} ] } }
//         ]
//     };
//     fs.writeFileSync(path.join(scenesDir, 'Untitled.json'), JSON.stringify(sceneJson, null, 2));
// }

// async function forcePlayerFullscreen(p) {
//     if (!p) return;
//     try {
//         await p.evaluate(() => {
//             document.documentElement.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('overflow', 'hidden', 'important');
//             document.documentElement.style.setProperty('overflow', 'hidden', 'important');

//             let iframes = Array.from(document.querySelectorAll('iframe'));
//             let mainIframe = null; let maxScore = -1;
//             iframes.forEach(ifr => {
//                 let w = ifr.clientWidth; let h = ifr.clientHeight; let area = w * h;
//                 if (area < 5000) return; let score = area;
//                 if (ifr.hasAttribute('allowfullscreen') || ifr.hasAttribute('webkitallowfullscreen')) score += 10000000;
//                 if (h > w) score = -1;
//                 if (score > maxScore) { maxScore = score; mainIframe = ifr; }
//             });

//             if (mainIframe) {
//                 iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                 mainIframe.style.setProperty('position', 'fixed', 'important');
//                 mainIframe.style.setProperty('top', '0px', 'important');
//                 mainIframe.style.setProperty('left', '0px', 'important');
//                 mainIframe.style.setProperty('width', '100vw', 'important');
//                 mainIframe.style.setProperty('height', '100vh', 'important');
//                 mainIframe.style.setProperty('z-index', '2147483645', 'important'); 
//                 mainIframe.style.setProperty('background-color', 'black', 'important');
//                 mainIframe.style.setProperty('border', 'none', 'important');
//                 mainIframe.style.setProperty('opacity', '1', 'important');
//                 mainIframe.style.setProperty('display', 'block', 'important');
//                 mainIframe.style.setProperty('visibility', 'visible', 'important');
//             }

//             const junkClasses = '.chat, #chat, header, footer, .sidebar, .banner, .ads, [class*="overlay"]:not(#smart-stream-overlay):not(#stream-recovery-overlay):not(#sport4u-watermark):not(#sport4u-black-overlay):not(#sport4u-random-pic):not(#sport4u-video-overlay)';
//             document.querySelectorAll(junkClasses).forEach(el => { try { el.remove(); } catch(e){ el.style.setProperty('display', 'none', 'important'); } });
//         });
//     } catch(e) {}
// }

// async function waitForActiveVisualReady(p) {
//     // 🟢 Agar black screen hai toh video dhundhne ka 20s wait bypass kar do
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return true; 
    
//     if (!p) return false;
//     let readyCount = 0;
//     for (let i = 0; i < 40; i++) { // Max 20 seconds
//         try {
//             const framePromises = p.frames().map(async (frame) => {
//                 if (frame.isDetached()) return false;
//                 try {
//                     return await frame.evaluate(() => {
//                         const v = document.querySelector('video:not(#sport4u-video-overlay)');
//                         return (v && !v.paused && v.currentTime > 0);
//                     });
//                 } catch(err) { return false; }
//             });
            
//             const results = await Promise.all(framePromises);
//             const isReady = results.some(r => r === true);
            
//             if (isReady) readyCount++; else readyCount = 0;
//             if (readyCount >= 3) return true; // 3 baar tasalli karega
//         } catch(e) {}
//         await new Promise(r => setTimeout(r, 500));
//     }
//     return false;
// }

// async function triggerSmartUnmute(p) {
//     for (const frame of p.frames()) {
//         try {
//             if (frame.isDetached()) continue;
//             await frame.evaluate(() => {
//                 const potentialElements = Array.from(document.querySelectorAll('button, div, span, a, i'));
//                 potentialElements.forEach(el => {
//                     const text = (el.innerText || el.textContent || '').trim().toUpperCase();
//                     const onClickStr = (el.getAttribute('onclick') || '').toLowerCase();
//                     const matchesText = text.includes('UNMUTE') || text.includes('MUTE ME') || text.includes('STREAM UNMUTE') || text.includes('AUDIO');
//                     const matchesJS = onClickStr.includes('unmute') || onClickStr.includes('volume') || onClickStr.includes('audio');
//                     if (matchesText || matchesJS) {
//                         const rect = el.getBoundingClientRect();
//                         const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';
//                         if (isVisible) { try { el.click(); } catch(e) {} try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } catch(e) {} }
//                     }
//                 });
//                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(media => { if (media.muted) { media.muted = false; media.volume = 1.0; } });
//             }).catch(() => {});
//         } catch (e) {}
//     }
// }

// async function initializeVideo(p, startMuted) {
//     if (!p) return;
    
//     // 🔴 FIX 1: Agar YAML mein audio OFF hai, toh stream ko permanently mute kar do
//     if (!ENABLE_STREAM_AUDIO) startMuted = true;
    
//     try {
//         if (SERVER_SELECTION !== 'None') {
//             console.log(`[*] Clicking specific Server: ${SERVER_SELECTION}`);
//             let serverClicked = false; let serverAttempts = 0;
//             while (!serverClicked && serverAttempts < 10) { 
//                 serverAttempts++;
//                 try {
//                     const clickSuccess = await p.evaluate((serverName) => {
//                         const buttons = Array.from(document.querySelectorAll('button'));
//                         const targetBtn = buttons.find(b => b.innerText && b.innerText.trim().includes(serverName));
//                         if (targetBtn) { targetBtn.click(); return true; }
//                         return false;
//                     }, SERVER_SELECTION);
//                     if (clickSuccess) { serverClicked = true; await new Promise(r => setTimeout(r, 2000)); await p.bringToFront(); } 
//                     else await new Promise(r => setTimeout(r, 2000));
//                 } catch (err) { await new Promise(r => setTimeout(r, 2000)); }
//             }
//         }

//         console.log('[*] Checking if Video is Autoplaying or Needs a Play Button...');
//         let isVideoPlaying = false; let attempts = 0;

//         while (!isVideoPlaying && attempts < 15) {
//             for (const frame of p.frames()) {
//                 try {
//                     if (frame.isDetached()) continue;
//                     const autoPlayed = await frame.evaluate(() => {
//                         let playing = false;
//                         document.querySelectorAll('video:not(#sport4u-video-overlay)').forEach(v => { 
//                             if (v.clientWidth > 50) { 
//                                 // 🟢 KING1 FIX: Force Unmute & Play aggressive check
//                                 if (v.paused) {
//                                     v.muted = false;
//                                     v.volume = 1.0;
//                                     v.play().catch(()=>{}); 
//                                 }
//                                 if (!v.paused && v.currentTime > 0) {
//                                     v.muted = false; 
//                                     v.volume = 1.0; 
//                                     playing = true; 
//                                 }
//                             } 
//                         });
//                         return playing;
//                     });
//                     if (autoPlayed) { isVideoPlaying = true; break; }

//                     const playBtn = await frame.$('.jw-icon-display[aria-label="Play"], button[data-plyr="play"], .vjs-big-play-button, [class*="unmute"], .fp-play, .play-wrapper, #play-btn'); // Added generic classes
//                     if (playBtn) {
//                         const isVisible = await frame.evaluate(el => { const style = window.getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'; }, playBtn);
//                         if (isVisible) { await frame.evaluate(el => el.click(), playBtn); await new Promise(r => setTimeout(r, 3000)); isVideoPlaying = true; break; }
//                     }
//                 } catch (err) {}
//             }
//             if (!isVideoPlaying) await new Promise(r => setTimeout(r, 2000));
//             attempts++;
//         }

//         console.log('[*] Scanning for Exact Real Video Player...');
//         let targetFrame = null;
//         for (const frame of p.frames()) {
//             try { const isRealLiveStream = await frame.evaluate(() => { const vid = document.querySelector('video:not(#sport4u-video-overlay)'); return vid && vid.clientWidth > 50 && vid.clientHeight > 50; }); if (isRealLiveStream) { targetFrame = frame; break; } } catch (e) { }
//         }

//         await forcePlayerFullscreen(p);

//         await p.evaluate(() => {
//             setInterval(() => {
//                 try {
//                     let iframes = Array.from(document.querySelectorAll('iframe'));
//                     let mainIframe = iframes.find(ifr => ifr.style.width === '100vw' && ifr.style.height === '100vh');
//                     if (mainIframe) {
//                         iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                     }
//                 } catch (err) {}
//             }, 500); 
//         }).catch(() => {});


//        if(targetFrame) {
//             await targetFrame.evaluate((muteVideo) => {
//                 window.isStreamMuted = muteVideo; 

//                 // 🎙️ ZERO-BUZZ DEEP VOICE CHANGER (Smooth Windowed Pitch + Deep Formant Shift)
//                 function applyDeepVoiceChanger(mediaEl) {
//                     if (mediaEl.dataset.voiceChanged === 'true') return;
//                     try {
//                         const AudioCtx = window.AudioContext || window.webkitAudioContext;
//                         if (!AudioCtx) return;
//                         if (!window._customAudioCtx) window._customAudioCtx = new AudioCtx();
//                         const ctx = window._customAudioCtx;
//                         if (ctx.state === 'suspended') ctx.resume();

//                         const source = ctx.createMediaElementSource(mediaEl);

//                         // 1. Sub-Rumbler Highpass (55Hz se niche ki fizool gungunahat/buzz hatane ke liye)
//                         const subClean = ctx.createBiquadFilter();
//                         subClean.type = 'highpass';
//                         subClean.frequency.value = 60;

//                         // 2. Smooth Windowed Pitch Shifter (Zero Click/Buzz using Raised-Cosine Crossfade)
//                         const sampleRate = ctx.sampleRate;
//                         const grainSize = 2048; // ~42ms zero-lag window
//                         const pitchRatio = 0.78; // 22% Deeper/Moti Aawaz (1.0 = normal, 0.78 = deep heavy voice)

//                         const pitchNode = ctx.createScriptProcessor(grainSize, 1, 1);
//                         const bufferLen = grainSize * 4;
//                         const delayBuffer = new Float32Array(bufferLen);
//                         let writeIndex = 0;
//                         let phase1 = 0;
//                         let phase2 = 0.5;
//                         const phaseStep = (1.0 - pitchRatio) / grainSize;

//                         pitchNode.onaudioprocess = function(e) {
//                             const input = e.inputBuffer.getChannelData(0);
//                             const output = e.outputBuffer.getChannelData(0);

//                             for (let i = 0; i < input.length; i++) {
//                                 delayBuffer[writeIndex] = input[i];

//                                 // Dual rotating read pointers
//                                 phase1 += phaseStep;
//                                 if (phase1 >= 1.0) phase1 -= 1.0;
//                                 if (phase1 < 0.0) phase1 += 1.0;

//                                 phase2 = phase1 + 0.5;
//                                 if (phase2 >= 1.0) phase2 -= 1.0;

//                                 const delay1 = phase1 * grainSize;
//                                 const delay2 = phase2 * grainSize;

//                                 // Linear interpolation for smooth audio reading (no metallic buzz)
//                                 let readPos1 = writeIndex - delay1;
//                                 if (readPos1 < 0) readPos1 += bufferLen;
//                                 const idx1 = Math.floor(readPos1);
//                                 const frac1 = readPos1 - idx1;
//                                 const sample1 = delayBuffer[idx1] * (1 - frac1) + delayBuffer[(idx1 + 1) % bufferLen] * frac1;

//                                 let readPos2 = writeIndex - delay2;
//                                 if (readPos2 < 0) readPos2 += bufferLen;
//                                 const idx2 = Math.floor(readPos2);
//                                 const frac2 = readPos2 - idx2;
//                                 const sample2 = delayBuffer[idx2] * (1 - frac2) + delayBuffer[(idx2 + 1) % bufferLen] * frac2;

//                                 // Smooth Hann Window Crossfade (Jump par aawaz 0 hoti hai, isliye 0% Buzz!)
//                                 const win1 = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phase1));
//                                 const win2 = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phase2));

//                                 output[i] = (sample1 * win1) + (sample2 * win2);
//                                 writeIndex = (writeIndex + 1) % bufferLen;
//                             }
//                         };

//                         // 3. Chest Resonance Boost (Aawaz mein mardana bhaari-pan laane ke liye)
//                         const chestBoost = ctx.createBiquadFilter();
//                         chestBoost.type = 'peaking';
//                         chestBoost.frequency.value = 165;
//                         chestBoost.Q.value = 1.2;
//                         chestBoost.gain.value = 5; // Clean +5dB chest warmth

//                         // 4. Vocal Formant Shift (Original commentator ki pehchan/timbre badalne ke liye)
//                         const formantCut = ctx.createBiquadFilter();
//                         formantCut.type = 'peaking';
//                         formantCut.frequency.value = 2400;
//                         formantCut.Q.value = 1.5;
//                         formantCut.gain.value = -6;

//                         // 5. Smooth High-Cut (Sharp robotic edges hatane ke liye)
//                         const highCut = ctx.createBiquadFilter();
//                         highCut.type = 'lowpass';
//                         highCut.frequency.value = 3800;

//                         // 6. Broadcast Limiter/Compressor (Aawaz phatne ya clip hone se bachane ke liye)
//                         const compressor = ctx.createDynamicsCompressor();
//                         compressor.threshold.value = -16;
//                         compressor.knee.value = 20;
//                         compressor.ratio.value = 6;
//                         compressor.attack.value = 0.003;
//                         compressor.release.value = 0.150;

//                         // Connect Full Pipeline -> Output
//                         source.connect(subClean);
//                         subClean.connect(pitchNode);
//                         pitchNode.connect(chestBoost);
//                         chestBoost.connect(formantCut);
//                         formantCut.connect(highCut);
//                         highCut.connect(compressor);
//                         compressor.connect(ctx.destination);

//                         // Memory Garbage Collection se bachane ke liye global reference save karein
//                         window._activePitchNode = pitchNode;

//                         mediaEl.dataset.voiceChanged = 'true';
//                         console.log('[🎙️] Crystal-Clear Deep Voice Changer Activated (0% Buzz, 100% Sync)');
//                     } catch (err) {}
//                 }

//                 setInterval(() => {
//                     try {
//                         const style = document.createElement('style');
//                         style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//                         document.head.appendChild(style);

//                         const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         let realVideo = null;

//                         mediaElements.forEach(media => { 
//                             media.muted = window.isStreamMuted; 
//                             media.volume = window.isStreamMuted ? 0.0 : 1.0; 
//                             if (!window.isStreamMuted) {
//                                 applyDeepVoiceChanger(media);
//                                 if (window._customAudioCtx && window._customAudioCtx.state === 'suspended') {
//                                     window._customAudioCtx.resume().catch(()=>{});
//                                 }
//                             }
//                         });
//                         if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//                         for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//                         if (!realVideo && videos.length > 0) realVideo = videos[0];

//                         if (realVideo) { 
//                             let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//                             playerWrap.style.setProperty('position', 'fixed', 'important');
//                             playerWrap.style.setProperty('top', '0px', 'important');
//                             playerWrap.style.setProperty('left', '0px', 'important');
//                             playerWrap.style.setProperty('width', '100vw', 'important');
//                             playerWrap.style.setProperty('height', '100vh', 'important');
//                             playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//                             playerWrap.style.setProperty('background-color', 'black', 'important');
//                             playerWrap.style.setProperty('opacity', '1', 'important');
//                             playerWrap.style.setProperty('visibility', 'visible', 'important');
//                             playerWrap.style.setProperty('display', 'block', 'important');
//                             if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//                             realVideo.style.setProperty('object-fit', 'contain', 'important');
//                         }
//                     } catch(err) {}
//                 }, 500); 
//             }, startMuted).catch(() => {});
//         }

        
//         // =================== 1 : work but very hard pitch ==============
        
//         // if(targetFrame) {
//         //     await targetFrame.evaluate((muteVideo) => {
//         //         window.isStreamMuted = muteVideo; 

//         //         // 🎙️ ZERO-LATENCY DEEP VOICE CHANGER (Moti Aawaz + Anti-Match DSP)
//         //         function applyDeepVoiceChanger(mediaEl) {
//         //             if (mediaEl.dataset.voiceChanged === 'true') return;
//         //             try {
//         //                 const AudioCtx = window.AudioContext || window.webkitAudioContext;
//         //                 if (!AudioCtx) return;
//         //                 if (!window._customAudioCtx) window._customAudioCtx = new AudioCtx();
//         //                 const ctx = window._customAudioCtx;
//         //                 if (ctx.state === 'suspended') ctx.resume();

//         //                 const source = ctx.createMediaElementSource(mediaEl);

//         //                 // 1. Real-Time Pitch Shifter (Jungle-style Dual Delay Line - 0ms Sync Lag!)
//         //                 const bufferTime = 0.080;
//         //                 const fadeTime = 0.035;
//         //                 const shiftRatio = -0.22; // -22% Pitch Drop (Moti/Bhaari Aawaz)

//         //                 const mod1 = ctx.createOscillator();
//         //                 const mod2 = ctx.createOscillator();
//         //                 const modGain1 = ctx.createGain();
//         //                 const modGain2 = ctx.createGain();
//         //                 const delay1 = ctx.createDelay(1.0);
//         //                 const delay2 = ctx.createDelay(1.0);
//         //                 const fade1 = ctx.createGain();
//         //                 const fade2 = ctx.createGain();
//         //                 const mix = ctx.createGain();

//         //                 // Sawtooth waves for continuous real-time pitch shifting without changing video speed
//         //                 const freq = 1 / (bufferTime - fadeTime);
//         //                 mod1.type = 'sawtooth';
//         //                 mod2.type = 'sawtooth';
//         //                 mod1.frequency.value = freq;
//         //                 mod2.frequency.value = freq;

//         //                 modGain1.gain.value = -shiftRatio * (bufferTime / 2);
//         //                 modGain2.gain.value = -shiftRatio * (bufferTime / 2);

//         //                 delay1.delayTime.value = bufferTime / 2;
//         //                 delay2.delayTime.value = bufferTime / 2;

//         //                 mod1.connect(modGain1);
//         //                 mod2.connect(modGain2);
//         //                 modGain1.connect(delay1.delayTime);
//         //                 modGain2.connect(delay2.delayTime);

//         //                 source.connect(delay1);
//         //                 source.connect(delay2);
//         //                 delay1.connect(fade1);
//         //                 delay2.connect(fade2);

//         //                 fade1.gain.value = 0.55;
//         //                 fade2.gain.value = 0.55;

//         //                 fade1.connect(mix);
//         //                 fade2.connect(mix);

//         //                 mod1.start(0);
//         //                 mod2.start(ctx.currentTime + (bufferTime - fadeTime) / 2);

//         //                 // 2. Heavy Bass Boost (Aawaz ko aur bhaari aur deep banane ke liye)
//         //                 const bassBoost = ctx.createBiquadFilter();
//         //                 bassBoost.type = 'lowshelf';
//         //                 bassBoost.frequency.value = 220;
//         //                 bassBoost.gain.value = 8; // +8dB Heavy Bass

//         //                 // 3. High-Cut Warmth Filter (Patli aawaz aur robotic hiss hatane ke liye)
//         //                 const highCut = ctx.createBiquadFilter();
//         //                 highCut.type = 'lowpass';
//         //                 highCut.frequency.value = 3400;

//         //                 // 4. Dynamics Compressor (Volume barabar aur clear rakhne ke liye)
//         //                 const compressor = ctx.createDynamicsCompressor();
//         //                 compressor.threshold.value = -20;
//         //                 compressor.knee.value = 30;
//         //                 compressor.ratio.value = 8;
//         //                 compressor.attack.value = 0.005;
//         //                 compressor.release.value = 0.150;

//         //                 // Connect Full Pipeline -> Output
//         //                 mix.connect(bassBoost);
//         //                 bassBoost.connect(highCut);
//         //                 highCut.connect(compressor);
//         //                 compressor.connect(ctx.destination);

//         //                 mediaEl.dataset.voiceChanged = 'true';
//         //                 console.log('[🎙️] Deep Voice Changer Activated (100% Sync Locked)');
//         //             } catch (err) {
//         //                 // Fallback: Agar CORS ki wajah se WebAudio block ho, toh micro pitch/formant lagao
//         //                 try {
//         //                     mediaEl.preservesPitch = false;
//         //                     mediaEl.mozPreservesPitch = false;
//         //                     mediaEl.webkitPreservesPitch = false;
//         //                 } catch(e) {}
//         //             }
//         //         }

//         //         setInterval(() => {
//         //             try {
//         //                 const style = document.createElement('style');
//         //                 style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//         //                 document.head.appendChild(style);

//         //                 const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//         //                 const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//         //                 let realVideo = null;

//         //                 mediaElements.forEach(media => { 
//         //                     media.muted = window.isStreamMuted; 
//         //                     media.volume = window.isStreamMuted ? 0.0 : 1.0; 
//         //                     if (!window.isStreamMuted) {
//         //                         applyDeepVoiceChanger(media);
//         //                         if (window._customAudioCtx && window._customAudioCtx.state === 'suspended') {
//         //                             window._customAudioCtx.resume().catch(()=>{});
//         //                         }
//         //                     }
//         //                 });
//         //                 if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//         //                 for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//         //                 if (!realVideo && videos.length > 0) realVideo = videos[0];

//         //                 if (realVideo) { 
//         //                     let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//         //                     playerWrap.style.setProperty('position', 'fixed', 'important');
//         //                     playerWrap.style.setProperty('top', '0px', 'important');
//         //                     playerWrap.style.setProperty('left', '0px', 'important');
//         //                     playerWrap.style.setProperty('width', '100vw', 'important');
//         //                     playerWrap.style.setProperty('height', '100vh', 'important');
//         //                     playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//         //                     playerWrap.style.setProperty('background-color', 'black', 'important');
//         //                     playerWrap.style.setProperty('opacity', '1', 'important');
//         //                     playerWrap.style.setProperty('visibility', 'visible', 'important');
//         //                     playerWrap.style.setProperty('display', 'block', 'important');
//         //                     if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//         //                     realVideo.style.setProperty('object-fit', 'contain', 'important');
//         //                 }
//         //             } catch(err) {}
//         //         }, 500); 
//         //     }, startMuted).catch(() => {});
//         // }

//     } catch (e) { }

//     // FIX: Smart Unmute tab hi chalega jab YAML mein Audio ON ho
//     if (!startMuted && ENABLE_STREAM_AUDIO) { await triggerSmartUnmute(p); await new Promise(r => setTimeout(r, 1000)); }
    
//     // INJECT ALL OVERLAYS NOW
//     await applyAllOverlays(p);
// }

// async function checkPageStatus(p) {
//     if (!p) return { status: 'DEAD' };
    
//     // 🟢 Agar empty URL hai toh isko hamesha HEALTHY declare karo taake Watchdog page ko refresh ya reload na kare
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) {
//         return { status: 'HEALTHY', currentTime: Date.now() / 1000, decodedFrames: 1000 };
//     }

//     try {
//         // Saare iframes ko ek sath check karne ki logic (Parallel Promises)
//         const framePromises = p.frames().map(async (frame) => {
//             if (frame.isDetached()) return null;
//             try {
//                 return await Promise.race([
//                     frame.evaluate(() => {
//                         const bodyText = document.body ? document.body.innerText.toLowerCase() : "";
//                         if (bodyText.includes("stream error") || bodyText.includes("stream unavailable") || bodyText.includes("404") || bodyText.includes("domain is blocked") || bodyText.includes("error: forbidden")) {
//                             return { status: 'CRITICAL_ERROR' };
//                         }
                        
//                         // Video dhundne ki ninja technique
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         for (let v of videos) {
//                             if (v.clientWidth > 10 || !v.paused) {
//                                 let frames = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : (v.webkitDecodedFrameCount || 0);
//                                 return { status: 'HEALTHY', currentTime: v.currentTime, decodedFrames: frames };
//                             }
//                         }
//                         return null;
//                     }),
//                     new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 2000))
//                 ]);
//             } catch (err) { return null; }
//         });

//         const results = await Promise.all(framePromises);
        
//         // Agar kisi ek iframe mein bhi video mil gayi toh HEALTHY return kar do
//         for (let res of results) {
//             if (res && res.status === 'CRITICAL_ERROR') return res;
//             if (res && res.status === 'HEALTHY') return res;
//         }
        
//         return { status: 'LOADING_OR_DEAD' }; 
//     } catch (e) { return { status: 'DEAD' }; }
// }
// // =========================================================================================
// // 🔄 SINGLE-SYSTEM WATCHDOG
// // =========================================================================================
// async function startWatchdog() {
//     let lastTime = -1; 
//     let lastDecodedFrames = -1; 
//     let frozenTimestamp = Date.now();
//     let ticks = 0; let setupTime = Date.now(); 
//     let isWarmup = true; const WARMUP_MS = 15000; 
//     let strikes = 0; 
//     let streamStartTime = Date.now();

//     while (true) {
//         if (!browser || !browser.isConnected()) {
//             console.log('\n[🚨] BROWSER DISCONNECTED -> RESTARTING SYSTEM');
//             return; 
//         }

//         let currentUrlStr = urlList[currentUrlIndex].url;
//         let activeStatus = await checkPageStatus(page);

//         if (phaseEndTime && Date.now() >= phaseEndTime) {
//             if (currentPhaseIndex + 1 < phases.length) {
//                 console.log(`\n[⏰] PHASE TIME UP! Switching to Next Phase...`);
//                 currentPhaseIndex++; urlList = phases[currentPhaseIndex].urls; currentUrlIndex = 0;
//                 currentUrlStr = urlList[currentUrlIndex].url;
//                 phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//                 activeStatus.status = 'PHASE_CHANGE'; 
//             } else { phaseEndTime = null; }
//         }

//         if (activeStatus.status === 'DEAD' || activeStatus.status === 'CRITICAL_ERROR' || activeStatus.status === 'LOADING_OR_DEAD') {
//             strikes++;
//             if (strikes < 5) {
//                 console.log(`[⚠️] WARNING: Stream reported ${activeStatus.status} (Strike ${strikes}/5). Verifying...`);
//                 await new Promise(r => setTimeout(r, 2000));
//                 continue; 
//             } else {
//                 activeStatus.status = 'DEAD'; 
//             }
//         } else {
//             strikes = 0; 
//         }

//         if (activeStatus.status === 'HEALTHY' && !isWarmup) {
//             let elapsedMs = Date.now() - streamStartTime;
//             let isExempted = NO_REFRESH_DOMAINS.some(domain => currentUrlStr.includes(domain));
//             if (elapsedMs > FORCE_REFRESH_MS && !isExempted) { activeStatus.status = 'FORCE_REFRESH'; }
//         }

//         if (activeStatus.status === 'HEALTHY') {
//             let isTimeStuck = (lastTime !== -1 && activeStatus.currentTime === lastTime && lastDecodedFrames === activeStatus.decodedFrames);
            
//             if (isTimeStuck) {
//                 // 🛡️ PATIENCE BOOST: 20 seconds tak buffer/freeze bardasht karega!
//                 if (Date.now() - frozenTimestamp > 20000) { activeStatus.status = 'FROZEN'; }
//             } else {
//                 lastTime = activeStatus.currentTime; 
//                 lastDecodedFrames = activeStatus.decodedFrames; 
//                 frozenTimestamp = Date.now();
                
//                 await hideLoadingUI(page); 
//                 for (const frame of page.frames()) {
//                     try { 
//                         if (!frame.isDetached()) { 
//                             frame.evaluate((audioOn) => { 
//                                 window.isStreamMuted = !audioOn; 
//                                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(m => { m.muted = !audioOn; m.volume = audioOn ? 1.0 : 0.0; }); 
//                             }, ENABLE_STREAM_AUDIO).catch(()=>{}); 
//                         } 
//                     } catch(e) {}
//                 }
//             }
//         }

//         ticks++;
//         if (ticks === 1 || ticks % 15 === 0) {
//             console.log(`\n==================================================`);
//             console.log(`[💓] STREAM HEARTBEAT: Status is ${activeStatus.status} | Time: ${activeStatus.currentTime !== undefined ? activeStatus.currentTime.toFixed(1) + 's' : 'N/A'} | Frames: ${activeStatus.decodedFrames !== undefined ? activeStatus.decodedFrames : 'N/A'}`);
//             console.log(`[▶️] CURRENTLY LIVE   : Server [${currentUrlIndex}] -> ${currentUrlStr}`);
//             console.log(`==================================================\n`);
//         }

//         if (activeStatus.status === 'FROZEN' || activeStatus.status === 'DEAD' || activeStatus.status === 'FORCE_REFRESH' || activeStatus.status === 'PHASE_CHANGE') {
            
//             strikes = 0; 
            
//             if (isWarmup && (Date.now() - setupTime < WARMUP_MS)) { 
//                 console.log(`[⏳] Ignoring ${activeStatus.status} because stream is in WARM-UP phase.`);
//                 await new Promise(r => setTimeout(r, 2000)); continue; 
//             }

//             console.log(`\n[!] ❌ WATCHDOG ACTION: ${activeStatus.status}. RELOADING PAGE...`);
//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch (e) {}

//             if (activeStatus.status !== 'PHASE_CHANGE' && activeStatus.status !== 'FORCE_REFRESH') {
//                 currentUrlIndex = (currentUrlIndex + 1) % urlList.length;
//             }
            
//             currentUrlStr = urlList[currentUrlIndex].url;

//             try { 
//                 await page.goto('about:blank'); 
//                 await showLoadingUI(page, "SWITCHING SERVER", "Connecting to a new stream...");
//             } catch(e) {}
            
//             try {
//                 await page.goto(currentUrlStr, { waitUntil: 'domcontentloaded', timeout: 60000 });
//                 await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
                
//                 await initializeVideo(page, false); 
                
//                 const activeVisualReady = await waitForActiveVisualReady(page);
//                 if (activeVisualReady) await hideLoadingUI(page);
//             } catch(e) { console.log(`[❌] Navigation Failed. Retrying next tick.`); }
            
//             setupTime = Date.now(); isWarmup = true; streamStartTime = Date.now(); 
//             lastTime = -1; lastDecodedFrames = -1; frozenTimestamp = Date.now();

//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {}
//         } 
//         await new Promise(r => setTimeout(r, 2000)); 
//     }
// }

// async function startDirectStreaming() {
//     console.log(`[*] Starting OBS Studio...`); setupOBSConfig();
//     obsProcess = spawn('obs', ['--startstreaming', '--minimize-to-tray']);
    
//     obsProcess.stdout.on('data', (data) => console.log(`[OBS]: ${data.toString().trim()}`));
//     obsProcess.stderr.on('data', (data) => {
//         const msg = data.toString().trim(); if (msg.includes('error') || msg.includes('fail')) console.log(`[OBS Error]: ${msg}`);
//     });

//     if (ENABLE_BACKGROUND_AUDIO) {
//         const bgAudiosInput = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100';
//         const audioConfigs = bgAudiosInput.split(',').map(a => a.trim()).filter(a => a.length > 0);
        
//         for (let config of audioConfigs) {
//             let parts = config.split('::');
//             let audioFile = parts[0].trim();
//             let rawVolume = parts.length > 1 ? parts[1].trim() : '100';
            
//             let tempPath = path.join(process.cwd(), audioFile);
//             if (fs.existsSync(tempPath)) {
//                 let volNumber = parseInt(rawVolume, 10); if (isNaN(volNumber)) volNumber = 100;
//                 let ffplayVolume = volNumber / 100;
//                 let aProc = spawn('ffplay', ['-nodisp', '-loop', '0', '-loglevel', 'warning', '-af', `volume=${ffplayVolume}`, tempPath]);
//                 audioProcesses.push(aProc);
//                 console.log(`[🎵] Playing Background Audio: ${audioFile} at ${volNumber}% volume`);
//             } else {
//                 console.log(`[❌] Background Audio NOT found: ${audioFile}`);
//             }
//         }
//     }

//     console.log('[*] Waiting for OBS to initialize...');
//     await new Promise(r => setTimeout(r, 6000));

//     let isObsConnected = false;
//     for (let attempt = 1; attempt <= 15; attempt++) {
//         try {
//             await Promise.race([obs.connect('ws://127.0.0.1:4455', 'secret'), new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 3000))]);
//             isObsConnected = true; console.log('[+] OBS Connected!'); break;
//         } catch (e) { await new Promise(r => setTimeout(r, 2000)); }
//     }

//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch(e){} }

// // browserArgs = [
// //         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
// //         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
// //         /* 🚨 REMOVED: '--disable-web-security' (This was triggering the fake block) */
// //         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
// //         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
// //         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2,PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies',
// //         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
// //         // 🟢 KING1 FIX: Force Chrome to use the default ALSA audio device (PulseAudio)
// //         '--alsa-output-device=default'
// //     ];

//     browserArgs = [
//         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
//         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
//         '--allow-file-access-from-files', '--disable-web-security', 
//         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
//         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
//         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2,PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies',
//         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
//         '--alsa-output-device=default'
//     ];
//     if (PROXY_ENGINE.includes('Cloudflare')) browserArgs.push('--proxy-server=socks5://127.0.0.1:40000');

//     browser = await createBrowserInstance(browserArgs); 
//     page = (await browser.pages())[0];

//     browser.on('targetcreated', async (target) => { if (target.type() === 'page') { const newPage = await target.page(); setTimeout(async () => { if (newPage && newPage !== page) { try { await newPage.close(); } catch(e) {} } }, 500); } });

//     await setupNetworkAdBlocker(page);
//     await applyPreloadFirewall(page);
//     await page.bringToFront(); 

//     try { await page.goto(urlList[currentUrlIndex].url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) {}
//     await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
//     await initializeVideo(page, false); 
    
//     const activeVisualReady = await waitForActiveVisualReady(page);
//     if (activeVisualReady) await hideLoadingUI(page); 
    
//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {} }

//     console.log(`\n[🎥] INITIAL CAPTURE STATUS: Ready to Broadcast`);
//     phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//     await startWatchdog();
// }

// async function mainLoop() {
//     await loadAllPictures(); // 🖼️ Pehle images net se download kar lo aur memory mein save kar lo
//     while (true) {
//         try { await startDirectStreaming(); } 
//         catch (error) {
//             console.error('\n[🚨] FATAL ENGINE ERROR:', error.message);
//             await cleanup();
//             await new Promise(r => setTimeout(r, 3000));
//         }
//     }
// }

// async function cleanup() {
//     try { await obs.disconnect(); } catch (e) { } 
//     if (browser) { try { await browser.close(); } catch(e) { } browser = null; }
//     if (obsProcess) { try { obsProcess.kill('SIGKILL'); } catch(e) { } obsProcess = null; }
//     if (audioProcesses && audioProcesses.length > 0) { audioProcesses.forEach(ap => { try { ap.kill('SIGKILL'); } catch(e) {} }); audioProcesses = []; }
//     try { execSync('pkill -9 obs || true', { stdio: 'ignore' }); execSync('pkill -9 chrome || true', { stdio: 'ignore' }); execSync('pkill -9 puppeteer || true', { stdio: 'ignore' }); execSync('pkill -9 ffplay || true', { stdio: 'ignore' }); } catch (e) { }
// }

// process.on('SIGINT', async () => { await cleanup(); process.exit(0); });

// const exactDurationMs = parseDurationToMs(process.env.CUSTOM_DURATION || 'None');
// if (exactDurationMs) { setTimeout(async () => { await cleanup(); process.exit(0); }, exactDurationMs); } 
// else {
//     // 🔄 SMART HANDOFF SYSTEM: Naya runner jaldi trigger hoga taake usko setup ka poora time mile
//     setTimeout(() => {
//         try {
//             const targetUrls = process.env.TARGET_URLS || 'https://sport4u.online'; 
//             const quality = process.env.STREAM_QUALITY || '110KBps (Balanced 480p)'; 
//             const server = process.env.SERVER_SELECTION || 'None';
//             const format = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
//             const blackOverlayStatus = process.env.ENABLE_BLACK_OVERLAY || 'OFF'; 
//             const blackOverlayOpacity = process.env.BLACK_OVERLAY_OPACITY || '100';
//             const streamAudioStatus = process.env.ENABLE_STREAM_AUDIO || 'ON';
//             const bgAudioStatus = process.env.ENABLE_BACKGROUND_AUDIO || 'ON'; 
//             const bgAudiosInputStatus = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100'; 
//             const picOverlayStatus = process.env.ENABLE_PIC_OVERLAY || 'OFF'; 
//             const textOverlayStatus = process.env.ENABLE_TEXT_OVERLAY || 'ON';
//             const videoOverlayStatus = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
//             const watermarkIconStatus = process.env.WATERMARK_ICON || 'Football ⚽';
//             const videoPositionStatus = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
//             const videoShowStatus = process.env.VIDEO_SHOW_TIME || '10';
//             const videoHideStatus = process.env.VIDEO_HIDE_TIME || '5';
//             const scoreboardMatchesStatus = process.env.SCOREBOARD_MATCHES || 'OFF';
//             const directVideoUrlStatus = process.env.DIRECT_VIDEO_URL || 'None';
            
//             console.log("[⏳] SMART HANDOFF: Triggering new GitHub Workflow in background...");
//             const cmd = `gh workflow run main.yml -f target_urls="${targetUrls}" -f direct_video_url="${directVideoUrlStatus}" -f youtube_stream_key="${YT_KEY}" -f facebook_stream_key="${FB_KEY}" -f stream_format="${format}" -f stream_quality="${quality}" -f server_selection="${server}" -f proxy_engine="${PROXY_ENGINE}" -f enable_black_overlay="${blackOverlayStatus}" -f black_overlay_opacity="${blackOverlayOpacity}" -f enable_stream_audio="${streamAudioStatus}" -f enable_background_audio="${bgAudioStatus}" -f enable_pic_overlay="${picOverlayStatus}" -f pic_urls="${PIC_URLS_INPUT}" -f enable_text_overlay="${textOverlayStatus}" -f watermark_icon="${watermarkIconStatus}" -f center_power_text="${CENTER_POWER_TEXT}" -f enable_video_overlay="${videoOverlayStatus}" -f video_overlay_position="${videoPositionStatus}" -f video_show_time="${videoShowStatus}" -f video_hide_time="${videoHideStatus}" -f background_audios="${bgAudiosInputStatus}" -f scoreboard_matches="${scoreboardMatchesStatus}" -f custom_duration="None"`;
//             execSync(cmd, { stdio: 'inherit' });
            
//             // 8 Minutes (480000ms) overlap time for new runner setup and OBS takeover
//             setTimeout(async () => { 
//                 console.log("[🔄] Handoff Time! Stopping old stream to let the new runner take over instantly.");
//                 await cleanup(); 
//                 process.exit(0); 
//             }, 480000); 
//         } catch (err) { }
//     }, 21000000); // Trigger at 5 hours 50 minutes (21000000ms)
// }

// mainLoop();











// const puppeteer = require('puppeteer-extra');
// const StealthPlugin = require('puppeteer-extra-plugin-stealth');
// puppeteer.use(StealthPlugin());

// const fs = require('fs');
// const path = require('path');
// const os = require('os');
// const { spawn, execSync } = require('child_process');
// const { OBSWebSocket } = require('obs-websocket-js'); 

// // =========================================================================================
// // 🛡️ GLOBAL CRASH PREVENTION SHIELD
// // =========================================================================================
// process.on('uncaughtException', (err) => {
//     console.error('\n========================================');
//     console.error('[💥] UNCAUGHT EXCEPTION');
//     console.error(err);
//     console.error('========================================\n');
// });

// process.on('unhandledRejection', (reason) => {
//     console.error('\n========================================');
//     console.error('[💥] UNHANDLED REJECTION');
//     console.error(reason);
//     console.error('========================================\n');
// });

// const obs = new OBSWebSocket(); 

// // =========================================================================================
// // ⏱️ BIG VARIABLE: FORCE AUTO-REFRESH TIME
// // =========================================================================================
// const FORCE_REFRESH_MINUTES = 9; 
// const FORCE_REFRESH_MS = FORCE_REFRESH_MINUTES * 60 * 1000;
// const NO_REFRESH_DOMAINS = ['youtube.com', 'facebook.com', 'streamed.pk', 'cricstreams.', 'sport4u.online', 'website-vercel-helper-d-jaja-3-2.vercel.app', 'websitestream.netlify.app'];

// // =========================================================================================
// // 🛠️ OUR CUSTOM OVERLAY ENV VARIABLES
// // =========================================================================================
// const selectedQuality = process.env.STREAM_QUALITY || 'Original (1080p Max)';
// const selectedFormat = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
// const ENABLE_BLACK_OVERLAY = process.env.ENABLE_BLACK_OVERLAY || 'OFF';
// const BLACK_OVERLAY_OPACITY = process.env.BLACK_OVERLAY_OPACITY || '100';
// const ENABLE_STREAM_AUDIO = process.env.ENABLE_STREAM_AUDIO !== 'OFF';
// const ENABLE_BACKGROUND_AUDIO = process.env.ENABLE_BACKGROUND_AUDIO === 'ON'; 
// const ENABLE_PIC_OVERLAY = process.env.ENABLE_PIC_OVERLAY === 'ON';
// const ENABLE_TEXT_OVERLAY = process.env.ENABLE_TEXT_OVERLAY === 'ON';
// const VIDEO_OVERLAY_MODE = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
// const VIDEO_OVERLAY_POSITION = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
// const VIDEO_SHOW_TIME = parseInt(process.env.VIDEO_SHOW_TIME) || 10;
// const VIDEO_HIDE_TIME = parseInt(process.env.VIDEO_HIDE_TIME) || 5;

// const WATERMARK_ICON_INPUT = process.env.WATERMARK_ICON || 'Football ⚽';
// const CENTER_POWER_TEXT = process.env.CENTER_POWER_TEXT || 'None';
// let MATCH_ICON = '⚽';
// if (WATERMARK_ICON_INPUT.includes('Cricket')) MATCH_ICON = '🏏';
// else if (WATERMARK_ICON_INPUT.includes('Both')) MATCH_ICON = '⚽ 🏏';

// const SERVER_SELECTION = process.env.SERVER_SELECTION || 'None';
// const PROXY_ENGINE = process.env.PROXY_ENGINE || 'Cloudflare WARP (Recommended)';

// const YT_KEY = process.env.YOUTUBE_KEY || '';
// const FB_KEY = process.env.FACEBOOK_KEY || '';
// const PIC_URLS_INPUT = process.env.PIC_URLS || '';

// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH UEFA NATIONS LEAGUE)
// // =========================================================================================
// // const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// // const TEAM_DB = {
// //     // --- UEFA NATIONS LEAGUE A GROUPS ---
// //     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' },
// //     3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
// //     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
// //     7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
// //     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' },
// //     11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
// //     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' },
// //     15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

// //     // --- OTHER TOP COUNTRIES ---
// //     21: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 22: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
// //     23: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 24: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
// //     25: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 26: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
// //     27: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 28: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
// //     29: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 30: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

// //     // --- CLUBS (Original Wikimedia SVGs - No Size Errors) ---
// //     51: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
// //     52: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
// //     53: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
// //     54: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
// //     55: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
// //     56: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
// //     57: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
// //     58: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
// //     59: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
// //     60: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
// //     61: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' }
// // };


// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH ALL UEFA LEAGUES A, B, C, D)
// // =========================================================================================
// const SCOREBOARD_LEAGUE = process.env.SCOREBOARD_LEAGUE || 'OFF';
// const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// const TEAM_DB = {
//     // --- UEFA LEAGUE A ---
//     // Group A1
//     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' }, 3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
//     // Group A2
//     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' }, 7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
//     // Group A3
//     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' }, 11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
//     // Group A4
//     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' }, 15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

//     // --- UEFA LEAGUE B ---
//     // Group B1
//     17: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 18: { name: 'Switzerland', flag: 'https://flagcdn.com/w40/ch.png' }, 19: { name: 'Slovenia', flag: 'https://flagcdn.com/w40/si.png' }, 20: { name: 'North Macedonia', flag: 'https://flagcdn.com/w40/mk.png' },
//     // Group B2
//     21: { name: 'Hungary', flag: 'https://flagcdn.com/w40/hu.png' }, 22: { name: 'Ukraine', flag: 'https://flagcdn.com/w40/ua.png' }, 23: { name: 'Georgia', flag: 'https://flagcdn.com/w40/ge.png' }, 24: { name: 'Northern Ireland', flag: 'https://flagcdn.com/w40/gb-nir.png' },
//     // Group B3
//     25: { name: 'Israel', flag: 'https://flagcdn.com/w40/il.png' }, 26: { name: 'Austria', flag: 'https://flagcdn.com/w40/at.png' }, 27: { name: 'Republic of Ireland', flag: 'https://flagcdn.com/w40/ie.png' }, 28: { name: 'Kosovo', flag: 'https://flagcdn.com/w40/xk.png' },
//     // Group B4
//     29: { name: 'Poland', flag: 'https://flagcdn.com/w40/pl.png' }, 30: { name: 'Bosnia and Herzegovina', flag: 'https://flagcdn.com/w40/ba.png' }, 31: { name: 'Romania', flag: 'https://flagcdn.com/w40/ro.png' }, 32: { name: 'Sweden', flag: 'https://flagcdn.com/w40/se.png' },

//     // --- UEFA LEAGUE C ---
//     // Group C1
//     33: { name: 'Albania', flag: 'https://flagcdn.com/w40/al.png' }, 34: { name: 'Finland', flag: 'https://flagcdn.com/w40/fi.png' }, 35: { name: 'Belarus', flag: 'https://flagcdn.com/w40/by.png' }, 36: { name: 'San Marino', flag: 'https://flagcdn.com/w40/sm.png' },
//     // Group C2
//     37: { name: 'Montenegro', flag: 'https://flagcdn.com/w40/me.png' }, 38: { name: 'Armenia', flag: 'https://flagcdn.com/w40/am.png' }, 39: { name: 'Cyprus', flag: 'https://flagcdn.com/w40/cy.png' }, 40: { name: 'Latvia', flag: 'https://flagcdn.com/w40/lv.png' },
//     // Group C3
//     41: { name: 'Kazakhstan', flag: 'https://flagcdn.com/w40/kz.png' }, 42: { name: 'Slovakia', flag: 'https://flagcdn.com/w40/sk.png' }, 43: { name: 'Faroe Islands', flag: 'https://flagcdn.com/w40/fo.png' }, 44: { name: 'Moldova', flag: 'https://flagcdn.com/w40/md.png' },
//     // Group C4
//     45: { name: 'Iceland', flag: 'https://flagcdn.com/w40/is.png' }, 46: { name: 'Bulgaria', flag: 'https://flagcdn.com/w40/bg.png' }, 47: { name: 'Estonia', flag: 'https://flagcdn.com/w40/ee.png' }, 48: { name: 'Luxembourg', flag: 'https://flagcdn.com/w40/lu.png' },

//     // --- UEFA LEAGUE D ---
//     // Group D1
//     49: { name: 'Malta', flag: 'https://flagcdn.com/w40/mt.png' }, 50: { name: 'Gibraltar', flag: 'https://flagcdn.com/w40/gi.png' }, 51: { name: 'Andorra', flag: 'https://flagcdn.com/w40/ad.png' },
//     // Group D2
//     52: { name: 'Lithuania', flag: 'https://flagcdn.com/w40/lt.png' }, 53: { name: 'Azerbaijan', flag: 'https://flagcdn.com/w40/az.png' }, 54: { name: 'Liechtenstein', flag: 'https://flagcdn.com/w40/li.png' },

//     // --- OTHER TOP COUNTRIES ---
//     61: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 62: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
//     63: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 64: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
//     65: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 66: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
//     67: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 68: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
//     69: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 70: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

//     // --- CLUBS ---
//     81: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
//     82: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     83: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     84: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     85: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
//     86: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     87: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     88: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
//     89: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     90: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
//     91: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' },




// // --- PREMIER LEAGUE ---
//     101: { name: 'AFC Bournemouth', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     102: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     103: { name: 'Aston Villa', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     104: { name: 'Brentford', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     105: { name: 'Brighton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     106: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     107: { name: 'Coventry City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     108: { name: 'Crystal Palace', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     109: { name: 'Everton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     110: { name: 'Fulham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     111: { name: 'Hull City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     112: { name: 'Ipswich Town', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     113: { name: 'Leeds United', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     114: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' }, 
//     115: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     116: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     117: { name: 'Newcastle', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     118: { name: 'Nott\'m Forest', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     119: { name: 'Sunderland', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     120: { name: 'Tottenham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LALIGA ---
//     121: { name: 'Athletic Club', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     122: { name: 'Atletico Madrid', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     123: { name: 'CA Osasuna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     124: { name: 'Deportivo Alaves', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     125: { name: 'Elche CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     126: { name: 'FC Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     127: { name: 'Getafe CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     128: { name: 'Levante UD', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     129: { name: 'Malaga CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     130: { name: 'Rayo Vallecano', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     131: { name: 'RC Celta', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     132: { name: 'Deportivo La Coruna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     133: { name: 'Espanyol', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     134: { name: 'Real Betis', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     135: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' },
//     136: { name: 'Racing Santander', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     137: { name: 'Real Sociedad', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     138: { name: 'Sevilla FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     139: { name: 'Valencia CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     140: { name: 'Villarreal CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- BUNDESLIGA ---
//     141: { name: 'FC Koln', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     142: { name: 'Union Berlin', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     143: { name: 'Mainz 05', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     144: { name: 'Bayer Leverkusen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     145: { name: 'Borussia Dortmund', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     146: { name: 'M\'gladbach', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     147: { name: 'Eintracht Frankfurt', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     148: { name: 'FC Augsburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     149: { name: 'FC Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' },
//     150: { name: 'Schalke 04', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     151: { name: 'Hamburger SV', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     152: { name: 'RB Leipzig', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     153: { name: 'SC Freiburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     154: { name: 'SC Paderborn', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     155: { name: 'SV Elversberg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     156: { name: 'Werder Bremen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     157: { name: 'TSG Hoffenheim', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     158: { name: 'VfB Stuttgart', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LIGUE 1 ---
//     159: { name: 'AJ Auxerre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     160: { name: 'Angers SCO', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     161: { name: 'AS Monaco', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     162: { name: 'ES Troyes', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     163: { name: 'FC Lorient', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     164: { name: 'Le Havre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     165: { name: 'Le Mans', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     166: { name: 'LOSC Lille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     167: { name: 'OGC Nice', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     168: { name: 'Marseille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     169: { name: 'Lyon', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     170: { name: 'Paris FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     171: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     172: { name: 'RC Lens', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     173: { name: 'Strasbourg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     174: { name: 'Stade Brestois', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     175: { name: 'Stade Rennais', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     176: { name: 'Toulouse FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- CRICKET (OFFICIAL COUNTRY FLAGS) ---
//     201: { name: 'Afghanistan', flag: 'https://flagcdn.com/w40/af.png' }, 202: { name: 'Australia', flag: 'https://flagcdn.com/w40/au.png' },
//     203: { name: 'Bangladesh', flag: 'https://flagcdn.com/w40/bd.png' }, 204: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' },
//     205: { name: 'India', flag: 'https://flagcdn.com/w40/in.png' }, 206: { name: 'Ireland', flag: 'https://flagcdn.com/w40/ie.png' },
//     207: { name: 'New Zealand', flag: 'https://flagcdn.com/w40/nz.png' }, 208: { name: 'Pakistan', flag: 'https://flagcdn.com/w40/pk.png' },
//     209: { name: 'South Africa', flag: 'https://flagcdn.com/w40/za.png' }, 210: { name: 'Sri Lanka', flag: 'https://flagcdn.com/w40/lk.png' },
//     211: { name: 'West Indies', flag: 'https://flagcdn.com/w40/jm.png' }, 212: { name: 'Zimbabwe', flag: 'https://flagcdn.com/w40/zw.png' },
//     213: { name: 'Canada', flag: 'https://flagcdn.com/w40/ca.png' }, 214: { name: 'Namibia', flag: 'https://flagcdn.com/w40/na.png' },
//     215: { name: 'Nepal', flag: 'https://flagcdn.com/w40/np.png' }, 216: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
//     217: { name: 'Oman', flag: 'https://flagcdn.com/w40/om.png' }, 218: { name: 'Papua New Guinea', flag: 'https://flagcdn.com/w40/pg.png' },
//     219: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 220: { name: 'UAE', flag: 'https://flagcdn.com/w40/ae.png' },
//     221: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }
// };


// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)

// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)
// // =========================================================================================
// let picSequenceData = []; // Ab sirf string nahi, objects save honge { src, duration }

// async function loadAllPictures() {
//     if (!ENABLE_PIC_OVERLAY) return;
//     picSequenceData = [];
    
//     // 1. Local Images (2 Seconds = 2000ms)
//     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
//     let seqIndex = 1;
//     while(true) {
//         let found = false;
//         for (let ext of possiblePicExts) {
//             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
//             if (fs.existsSync(tempPath)) {
//                 let extName = ext.replace('.', '');
//                 if (extName === 'jpg') extName = 'jpeg';
//                 const base64Data = fs.readFileSync(tempPath).toString('base64');
//                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
//                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
//                 found = true;
//                 break;
//             }
//         }
//         if (!found) break; 
//         seqIndex++;
//     }

//     // 2. URL Images Download (1 Second = 1000ms)
//     const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.startsWith('http'));
//     for (let i = 0; i < urls.length; i++) {
//         try {
//             console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
//             const resp = await fetch(urls[i]);
//             const arrayBuffer = await resp.arrayBuffer();
//             const base64Data = Buffer.from(arrayBuffer).toString('base64');
//             const contentType = resp.headers.get('content-type') || 'image/jpeg';
//             picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
//             console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
//         } catch(e) {
//             console.log(`[❌] Failed to download URL Pic ${i+1}: ${urls[i]}`);
//         }
//     }
// }


// // async function loadAllPictures() {
// //     if (!ENABLE_PIC_OVERLAY) return;
// //     picSequenceData = [];
    
// //     // 1. Local Images (2 Seconds = 2000ms)
// //     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
// //     let seqIndex = 1;
// //     while(true) {
// //         let found = false;
// //         for (let ext of possiblePicExts) {
// //             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
// //             if (fs.existsSync(tempPath)) {
// //                 let extName = ext.replace('.', '');
// //                 if (extName === 'jpg') extName = 'jpeg';
// //                 const base64Data = fs.readFileSync(tempPath).toString('base64');
// //                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
// //                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
// //                 found = true;
// //                 break;
// //             }
// //         }
// //         if (!found) break; 
// //         seqIndex++;
// //     }

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     // const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.length > 0);

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     const urls = PIC_URLS_INPUT.split('::').map(u => u.trim()).filter(u => u.length > 0);
    
// //     for (let i = 0; i < urls.length; i++) {
// //         try {
// //             if (urls[i].startsWith('data:image')) {
// //                 // Agar input pehle se Base64 hai, toh seedha add kar do (Download ki zaroorat nahi)
// //                 picSequenceData.push({ src: urls[i], duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded Base64 Pic ${i+1} (1s)`);
                
// //             } else if (urls[i].startsWith('http')) {
// //                 // Agar normal URL hai, toh fetch karke Base64 banalo
// //                 console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
// //                 const resp = await fetch(urls[i]);
// //                 const arrayBuffer = await resp.arrayBuffer();
// //                 const base64Data = Buffer.from(arrayBuffer).toString('base64');
// //                 const contentType = resp.headers.get('content-type') || 'image/jpeg';
                
// //                 picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
// //             }
// //         } catch(e) {
// //             console.log(`[❌] Failed to process Pic ${i+1}`);
// //         }
// //     }
// // }


// // =========================================================================================
// // 🎬 VIDEO OVERLAY PRELOAD (Base64)
// // =========================================================================================
// let videoOverlayBase64 = null;
// if (VIDEO_OVERLAY_MODE !== 'OFF') {
//     const videoOverlayPath = path.join(process.cwd(), 'video', 'video1.mp4'); 
//     if (fs.existsSync(videoOverlayPath)) {
//         const base64Data = fs.readFileSync(videoOverlayPath).toString('base64');
//         videoOverlayBase64 = `data:video/mp4;base64,${base64Data}`;
//         console.log(`[🎬] Found Video Overlay: video1.mp4 loaded into memory successfully.`);
//     } else {
//         console.log(`[🎬] Video Overlay NOT found. Skipping video overlay function.`);
//     }
// }

// let RES_W = 1920, RES_H = 1080, BITRATE = 5000;
// if (selectedQuality === '360p') { RES_W = 640; RES_H = 360; BITRATE = 800; }
// else if (selectedQuality === '480p') { RES_W = 854; RES_H = 480; BITRATE = 1500; }
// else if (selectedQuality === '720p') { RES_W = 1280; RES_H = 720; BITRATE = 3000; }
// else if (selectedQuality === '1080p') { RES_W = 1920; RES_H = 1080; BITRATE = 4500; }

// if (selectedFormat.includes('Shorts')) { let temp = RES_W; RES_W = RES_H; RES_H = temp; }
// console.log(`[🚀] Smart Engine Locked to: ${RES_W}x${RES_H} @ ${BITRATE}kbps`);

// // =========================================================================================
// // 🔄 DYNAMIC URL PARSER & PHASE SCHEDULER
// // =========================================================================================
// function parseDurationToMs(str) {
//     if (!str || str.toLowerCase() === 'none') return null;
//     let ms = 0; const hMatch = str.match(/(\d+)\s*h/i); const mMatch = str.match(/(\d+)\s*m/i);
//     if (hMatch) ms += parseInt(hMatch[1]) * 60 * 60 * 1000;
//     if (mMatch) ms += parseInt(mMatch[1]) * 60 * 1000;
//     return ms > 0 ? ms : null;
// }

// let rawUrls = (process.env.TARGET_URLS || '').trim();
// let IS_EMPTY_URL = false; // 🟢 Naya flag

// // Agar input empty hai ya kisi ne "None" likha hai
// if (rawUrls === '' || rawUrls.toLowerCase() === 'none') {
//     rawUrls = 'about:blank::None'; // Black blank page set karega
//     IS_EMPTY_URL = true; // 🟢 Flag ON kar diya
// }

// let phases = [];
// rawUrls.split('|').forEach(phaseStr => {
//     let parts = phaseStr.split('::');
//     let urlsPart = parts[0].trim();
//     let durationPart = parts.length > 1 ? parts[1].trim() : 'None';
    
//     let phaseUrls = urlsPart.split(',').map(u => {
//     let trimmed = u.trim();
//     let hangThreshold = 8000; 
//     if (trimmed.startsWith('!')) { hangThreshold = 20000; trimmed = trimmed.substring(1); }
//     // 🟢 UPDATE: Agar 'about:blank' hai toh uske aage https:// mat lagao
//     if (!trimmed.startsWith('http') && trimmed !== 'about:blank') trimmed = 'https://' + trimmed;
//     return { url: trimmed, hangTime: hangThreshold };
// }).filter(u => u.url !== 'https://');
    
//     if (phaseUrls.length > 0) {
//         phases.push({ urls: phaseUrls, durationStr: durationPart, durationMs: parseDurationToMs(durationPart) });
//     }
// });

// if (phases.length === 0) {
//     phases.push({ urls: [{ url: 'https://dadocric.st/player.php?id=starsp3&v=m', hangTime: 8000 }], durationStr: 'None', durationMs: null });
// }

// const DIRECT_VIDEO_URL = process.env.DIRECT_VIDEO_URL || 'None';

// let currentPhaseIndex = 0;
// let urlList = phases[currentPhaseIndex].urls;
// let currentUrlIndex = 0;
// let phaseEndTime = null;

// // =========================================================================================
// // 🎬 LOCAL VIDEO BROADCAST LOGIC (Overwrites Target URLs if video is downloaded)
// // =========================================================================================
// const localVideoPath = path.join(process.cwd(), 'live_video.mp4');
// if (fs.existsSync(localVideoPath)) {
//     console.log(`\n[🎥] LOCAL VIDEO DETECTED! Switching to Zero-Lag Local Player...`);
    
//     const htmlContent = `
//     <html style="margin:0; padding:0; background:black; overflow:hidden;">
//     <head><title>Live Video Player</title></head>
//     <body style="margin:0; padding:0; background:black; overflow:hidden; display:flex; justify-content:center; align-items:center; height:100vh;">
//         <video id="mainVideo" src="file://${localVideoPath.replace(/\\/g, '/')}" autoplay loop playsinline style="width:100vw; height:100vh; object-fit:contain; border:none;"></video>
//         <script>
//             const v = document.getElementById('mainVideo');
//             v.volume = 1.0;
//             v.muted = false;
//             v.play().catch(e => console.log('Autoplay blocked...'));
//         </script>
//     </body>
//     </html>`;
    
//     const htmlPath = path.join(process.cwd(), 'player.html');
//     fs.writeFileSync(htmlPath, htmlContent);
    
//     phases = [{
//         urls: [{ url: 'file://' + htmlPath.replace(/\\/g, '/'), hangTime: 8000 }],
//         durationStr: 'None',
//         durationMs: null
//     }];
//     currentPhaseIndex = 0;
//     urlList = phases[currentPhaseIndex].urls;
//     currentUrlIndex = 0;
//     IS_EMPTY_URL = true; // Stop watchdog refresh for local file
//     console.log(`[🚀] Local Player Locked & Ready: ${urlList[0].url}\n`);
// } else {
//     console.log(`\n[📅] TOTAL SCHEDULED MATCHES/PHASES: ${phases.length}`);
//     phases.forEach((p, i) => console.log(`  -> Phase ${i + 1}: ${p.urls.length} URLs | Duration: ${p.durationStr}`));
// }

// // Single System Variables
// let browserArgs = [];
// let browser = null; 
// let page = null;
// let obsProcess = null; let audioProcesses = [];

// async function createBrowserInstance(args) {
//     return await puppeteer.launch({
//         headless: false, 
//         defaultViewport: { width: RES_W, height: RES_H },
//         ignoreDefaultArgs: ['--enable-automation'], 
//         args: args
//     });
// }

// // =========================================================================================
// // 🛡️ OVERLAYS (Restored to Original)
// // =========================================================================================
// async function injectBlackOverlay(page) {
//     if (!page || ENABLE_BLACK_OVERLAY === 'OFF') return;
//     try {
//         await page.evaluate((overlayMode, opacityVal) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-black-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-black-overlay';
                        
//                         let rawOpacity = parseInt(opacityVal);
//                         let mainOpacity = rawOpacity > 100 ? 1 : (rawOpacity / 100);
//                         let baseCss = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; pointer-events: none !important; z-index: 2147483646 !important; opacity: ${mainOpacity} !important;`;
                        
//                         if (overlayMode.includes('Borders')) {
//                             container.style.cssText = baseCss;
//                             const topBlock = document.createElement('div'); topBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 40% !important; background-color: #000000 !important;`;
//                             const bottomBlock = document.createElement('div'); bottomBlock.style.cssText = `position: absolute !important; bottom: 0 !important; left: 0 !important; width: 100% !important; height: 30% !important; background-color: #000000 !important;`;
//                             const leftBlock = document.createElement('div'); leftBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 20% !important; height: 100% !important; background-color: #000000 !important;`;
//                             const rightBlock = document.createElement('div'); rightBlock.style.cssText = `position: absolute !important; top: 0 !important; right: 0 !important; width: 40% !important; height: 100% !important; background-color: #000000 !important;`;
//                             container.appendChild(topBlock); container.appendChild(bottomBlock); container.appendChild(leftBlock); container.appendChild(rightBlock);
//                         } else if (overlayMode.includes('Full Black')) { 
//                             container.style.cssText = baseCss + `background-color: #000000 !important;`; 
//                         } else if (overlayMode.includes('Tiny Holes')) { 
//                             let holeSize = 1;
//                             let extraDim = 0;
                            
//                             // Agar 100% se zyada ho, toh holes shrink honge aur overall shade dark hoga
//                             if (rawOpacity > 100) {
//                                 holeSize = Math.max(0.1, 1 - ((rawOpacity - 100) / 100)); // Shrinks hole physical size
//                                 extraDim = Math.min(1, (rawOpacity - 100) / 100);         // Increases background darkness
//                             }
                            
//                             // Updated Tiny Holes Pattern
//                             container.style.cssText = baseCss + `background-image: radial-gradient(circle, transparent ${holeSize}px, #000000 ${holeSize + 0.5}px) !important; background-size: 6px 6px !important; background-color: rgba(0, 0, 0, ${extraDim}) !important;`; 
                            
//                             // Aggressive Dimmer for 100+ Opacity
//                             if (rawOpacity > 100) {
//                                 const darkBlanket = document.createElement('div');
//                                 darkBlanket.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 100% !important; background-color: rgba(0, 0, 0, ${extraDim * 0.7}) !important; pointer-events: none !important; border: none !important; z-index: 1 !important;`;
//                                 container.appendChild(darkBlanket);
//                             }
//                         }
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, ENABLE_BLACK_OVERLAY, BLACK_OVERLAY_OPACITY);
//     } catch (e) {}
// }

// async function injectOfficialWatermark(page) {
//      if (!page || !ENABLE_TEXT_OVERLAY) return;
//      try {
//         await page.evaluate((icon, powerText) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-watermark')) {
//                         const overlay = document.createElement('div'); overlay.id = 'sport4u-watermark';

//                         let powerTextHTML = '';
//                         if (powerText && powerText.toLowerCase() !== 'none' && powerText.trim() !== '') {
//                             powerTextHTML = `
//                                 <div style="
//                                     display: inline-block;
//                                     font-size: 5.5vmin; 
//                                     font-weight: 900; 
//                                     text-transform: uppercase;
//                                     letter-spacing: 3px;
//                                     margin-bottom: 2vh;
//                                     padding: 1.2vh 4vw;
//                                     border-radius: 12px;
//                                     color: #ffffff; /* Solid White Text for 100% visibility */
//                                     text-shadow: 2px 2px 4px rgba(0,0,0,1), 0 0 15px rgba(255,255,255,0.6);
//                                     /* Box ka background jo color change karega */
//                                     background: linear-gradient(90deg, rgba(229, 9, 20, 0.85), rgba(255, 115, 0, 0.85), rgba(122, 0, 255, 0.85), rgba(229, 9, 20, 0.85));
//                                     background-size: 200% auto;
//                                     border: 2px solid rgba(255, 255, 255, 0.5);
//                                     box-shadow: 0 10px 25px rgba(0, 0, 0, 0.9), 0 0 25px rgba(255, 115, 0, 0.6);
//                                     animation: bgBoxShift 3s linear infinite, floatPulse 4s ease-in-out infinite;
//                                 ">
//                                     ${powerText}
//                                 </div>
//                             `;
//                         }

//                         overlay.innerHTML = `
//                             <div style="
//                                 font-size: 3.5vmin; 
//                                 margin-top: 2vh; 
//                                 color: #dddddd; 
//                                 text-shadow: 1px 1px 2px #000; 
//                                 text-align: center;
//                                 padding: 3vh;
//                                 border-radius: 15px;
//                                 background: linear-gradient(270deg, #1a0b1c, #0d1a26, #1c110a, #0a1c13, #1c0a0a);
//                                 background-size: 800% 800%;
//                                 animation: moveBg 12s ease infinite, colorShift 120s linear infinite;
//                             ">
//                                 ${powerTextHTML}

//                                 <div style="font-weight: bold; margin-bottom: 1vh;">Guys, please support me ❤️🙏</div>
//                                 <div style="font-size: 2.8vmin; color: #ffffff; font-style: italic; opacity: 0.95;">
//                                     "Before you skip this video, please check the pinned comment... Without it, my hard work feels incomplete. 😢👇"
//                                 </div>
                                
//                                 <div style="
//                                     display: flex;
//                                     justify-content: flex-end;
//                                     padding-right: 4%;
//                                     margin-top: 1.6vh;
//                                 ">
//                                     <div style="
//                                         display: inline-flex;
//                                         align-items: center;
//                                         gap: 6px;
//                                         background: linear-gradient(180deg, #0f3d29 0%, #061f14 100%);
//                                         border: 1.5px solid #d4af37;
//                                         color: #f3d478;
//                                         font-family: 'Georgia', serif;
//                                         font-weight: 700;
//                                         font-size: 2vmin;
//                                         letter-spacing: 1px;
//                                         padding: 0.5vh 2.2vw;
//                                         border-radius: 50px;
//                                         box-shadow: 0 4px 14px rgba(0, 0, 0, 0.7), 0 0 12px rgba(46, 204, 113, 0.25);
//                                     ">
//                                         TRUSTED & VERIFIED <span style="color: #4ade80; font-family: sans-serif; font-weight: 900;">✔</span>
//                                     </div>
//                                 </div>
//                             </div>

//                             <style>
//                                 @keyframes moveBg { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
//                                 @keyframes colorShift { 0% { filter: hue-rotate(0deg); } 100% { filter: hue-rotate(3600deg); } }
                                
//                                 /* Box Background Animation */
//                                 @keyframes bgBoxShift { to { background-position: 200% center; } }
                                
//                                 /* Floating and Pulsing Animation */
//                                 @keyframes floatPulse { 
//                                     0%, 100% { transform: translateY(0px) scale(1); box-shadow: 0 10px 25px rgba(0,0,0,0.9), 0 0 25px rgba(255, 115, 0, 0.6); } 
//                                     50% { transform: translateY(-8px) scale(1.03); box-shadow: 0 15px 35px rgba(0,0,0,1), 0 0 40px rgba(122, 0, 255, 0.8); } 
//                                 }
//                             </style>
//                         `;
                        
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important; background-color: rgba(0, 0, 0, 0.70) !important; color: #ffffff !important; padding: 1vh 2vw !important; font-family: 'Segoe UI', Arial, sans-serif !important; font-size: 4vmin !important; font-weight: bold !important; text-align: center !important; border-top: 0.3vmin solid #e50914 !important; border-bottom: 0.3vmin solid #e50914 !important; width: 100vw !important; height: auto !important; max-height: none !important; overflow: visible !important; box-sizing: border-box !important; display: flex !important; flex-direction: column !important; justify-content: flex-start !important; align-items: center !important; pointer-events: none !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, MATCH_ICON, CENTER_POWER_TEXT); 
//     } catch (e) {}
// }

// async function injectRandomPicOverlay(page) {
//     if (!page || !ENABLE_PIC_OVERLAY || picSequenceData.length === 0) return;
//     try {
//         await page.evaluate((picArray) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-random-pic')) {
//                         const overlay = document.createElement('img'); overlay.id = 'sport4u-random-pic';
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; object-fit: contain !important; z-index: 2147483647 !important; pointer-events: none !important; display: none !important; background-color: transparent !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
                        
//                         function triggerRandomShow() {
//                             if (!document.getElementById('sport4u-random-pic')) return; 
//                             const nextShowDelay = Math.floor(Math.random() * (15000 - 5000 + 1)) + 5000;
//                             setTimeout(() => {
//                                 const img = document.getElementById('sport4u-random-pic');
//                                 if (img) {
//                                     img.style.setProperty('display', 'block', 'important');
//                                     let currentSeqIndex = 0; 
//                                     img.src = picArray[currentSeqIndex].src; 
                                    
//                                     function showNext() {
//                                         currentSeqIndex++;
//                                         if(currentSeqIndex >= picArray.length) { 
//                                             img.style.setProperty('display', 'none', 'important'); 
//                                             triggerRandomShow(); 
//                                         } else { 
//                                             img.src = picArray[currentSeqIndex].src; 
//                                             setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                         }
//                                     }
//                                     setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                 }
//                             }, nextShowDelay);
//                         }
//                         triggerRandomShow();
//                     }
//                 } catch(e) {}
//             }, 2000); 
//         }, picSequenceData);
//     } catch (e) {}
// }

// async function injectVideoOverlay(page) {
//     if (!page || !videoOverlayBase64 || VIDEO_OVERLAY_MODE === 'OFF') return;
//     try {
//         await page.evaluate((base64Video, mode, position, showSecs, hideSecs) => {
//             let videoState = 'waiting'; 
//             let secondsCounter = 0;
//             setInterval(() => {
//                 try {
//                     let vid = document.getElementById('sport4u-video-overlay');
//                     if (!vid) {
//                         vid = document.createElement('video');
//                         vid.id = 'sport4u-video-overlay'; vid.src = base64Video; vid.muted = true; vid.playsInline = true; vid.loop = true;
                        
//                         // Smart Positioning System
//                         let posCss = '';
//                         if (position === 'Top Left') posCss = 'top: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Top Right') posCss = 'top: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Top Center') posCss = 'top: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
//                         else if (position === 'Middle Center') posCss = 'top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;';
//                         else if (position === 'Bottom Left') posCss = 'bottom: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Bottom Right') posCss = 'bottom: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Bottom Center') posCss = 'bottom: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
                        
//                         vid.style.cssText = `position: fixed !important; width: 25vw !important; z-index: 2147483648 !important; pointer-events: none !important; background-color: transparent !important; transition: opacity 1s ease-in-out !important; border-radius: 12px !important; box-shadow: 0px 10px 30px rgba(0,0,0,0.8) !important; opacity: 0 !important; ${posCss}`;
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(vid);
                        
//                         if (mode.includes('Always ON')) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.play().catch(()=>{}); 
//                         }
//                         videoState = 'waiting'; secondsCounter = 0;
//                     }
//                     if (mode.includes('Always ON')) { if (vid.paused) vid.play().catch(()=>{}); return; }
                    
//                     if (videoState === 'waiting') {
//                         secondsCounter++;
//                         if (secondsCounter >= hideSecs) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.currentTime = 0; 
//                             vid.play().catch(()=>{}); 
//                             videoState = 'playing'; 
//                             secondsCounter = 0; 
//                         }
//                     } else if (videoState === 'playing') {
//                         secondsCounter++;
//                         if (secondsCounter >= showSecs) { 
//                             vid.style.setProperty('opacity', '0', 'important'); 
//                             vid.pause(); 
//                             videoState = 'waiting'; 
//                             secondsCounter = 0; 
//                         }
//                     }
//                 } catch(e) {}
//             }, 1000); 
// }, videoOverlayBase64, VIDEO_OVERLAY_MODE, VIDEO_OVERLAY_POSITION, VIDEO_SHOW_TIME, VIDEO_HIDE_TIME);
//     } catch (e) {}
// }

// async function injectScoreboardOverlay(page) {
//     if (!page || SCOREBOARD_MATCHES === 'OFF' || SCOREBOARD_MATCHES.trim() === '') return;
//     try {
//         await page.evaluate((matchesStr, teamDB) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-scoreboard-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-scoreboard-overlay';
                        
//                         // Bottom 30% Fixed Container
//                         container.style.cssText = `position: fixed !important; bottom: 0 !important; left: 0 !important; width: 100vw !important; height: 35vh !important; pointer-events: none !important; z-index: 2147483648 !important; background: rgba(0, 0, 0, 0.75) !important; padding: 1.5vh 2vw !important; box-sizing: border-box !important; border-top: 2px solid #e50914 !important; display: flex !important; flex-direction: column !important; flex-wrap: wrap !important; align-content: flex-start !important; gap: 0.5vh 3vw !important;`;

//                         // Pura text pehle '|' se todain taake Leagues alag ho jayein
//                         let leagueGroups = matchesStr.split('|').map(g => g.trim()).filter(g => g.length > 0);

//                         leagueGroups.forEach((group) => {
//                             // Har group ko '=' se todain taake League Name aur Matches alag hon
//                             let parts = group.split('=');
//                             let leagueName = parts.length > 1 ? parts[0].trim() : '';
//                             let matchData = parts.length > 1 ? parts[1].trim() : parts[0].trim();

//                             // 🏆 Agar League ka naam hai, toh pehle uska title render karein
//                             if (leagueName) {
//                                 const headerRow = document.createElement('div');
//                                 headerRow.style.cssText = `width: max-content; color: #ffcc00; font-size: 3vmin; font-weight: 900; font-family: 'Segoe UI', Arial, sans-serif; text-transform: uppercase; letter-spacing: 1px; margin-top: 1vh; margin-bottom: 0.5vh; text-shadow: 1px 1px 2px rgba(0,0,0,0.8); border-bottom: 1px solid rgba(255, 204, 0, 0.5); padding-bottom: 0.2vh;`;
//                                 headerRow.innerText = leagueName;
//                                 container.appendChild(headerRow);
//                             }

//                             // Ab Matches ko '&' se todain aur render karein
//                             let matches = matchData.split('&').map(m => m.trim()).filter(m => m.length > 0);
                            
//                             matches.forEach((matchStr) => {
//                                 let teamParts = matchStr.split(',').map(p => p.trim());
//                                 let t1Id = teamParts[0]; 
//                                 let t2Id = teamParts[1];

//                                 let defaultImg = 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg';
                                
//                                 // 🟢 NAYA FIX: ID aur Name dono se search karne ki logic
//                                 const getTeam = (query) => {
//                                     if (teamDB[query]) return teamDB[query]; // Agar number (ID) hai toh direct match
//                                     let lowerQuery = query.toLowerCase();
//                                     for (let key in teamDB) {
//                                         if (teamDB[key].name.toLowerCase() === lowerQuery) {
//                                             return teamDB[key]; // Agar naam likha hai toh db se match
//                                         }
//                                     }
//                                     return { name: query, flag: defaultImg }; // Agar DB mein nahi hai toh wahi naam dikhao (bina 'Team' word ke)
//                                 };

//                                 let t1 = getTeam(t1Id);
//                                 let t2 = getTeam(t2Id);

//                                 const row = document.createElement('div');
//                                 row.style.cssText = `display: flex; justify-content: space-between; align-items: center; background: rgba(230, 235, 230, 0.95); border-radius: 4px; padding: 0.5vh 1.5vw; box-shadow: 0 2px 4px rgba(0,0,0,0.5); width: max-content; min-width: 32vw; max-height: 4vh; overflow: hidden; margin-bottom: 0.5vh;`;

//                                 row.innerHTML = `
//                                     <div style="display: flex; align-items: center; justify-content: flex-end; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         ${t1.name} 
//                                         <img src="${t1.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-left: 1vw;">
//                                     </div>
//                                     <div style="padding: 0 1.5vw; font-size: 3vmin; font-weight: 900; color: #333; font-family: 'Courier New', monospace;">
//                                         -
//                                     </div>
//                                     <div style="display: flex; align-items: center; justify-content: flex-start; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         <img src="${t2.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-right: 1vw;"> 
//                                         ${t2.name}
//                                     </div>
//                                 `;
//                                 container.appendChild(row);
//                             });
//                         });

//                         let target = document.body || document.documentElement;
//                         if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 2000);
//         }, SCOREBOARD_MATCHES, TEAM_DB);
//     } catch(e) {}
// }

// async function applyAllOverlays(page) {
//     if(!page) return;
//     await injectBlackOverlay(page);
//     await injectOfficialWatermark(page);
//     await injectRandomPicOverlay(page);
//     await injectVideoOverlay(page);
//     await injectScoreboardOverlay(page); // SCOREBOARD ACTIVATED
// }

// // =========================================================================================
// // 🛡️ NETWORK BLOCKER & FIREWALL
// // =========================================================================================
// async function setupNetworkAdBlocker(p) {
//     if (!p) return;
//     try {
//         await p.setRequestInterception(true);
//         p.on('request', (request) => {
//             const url = request.url().toLowerCase();
//             const type = request.resourceType();

//             if (request.isNavigationRequest() && request.frame() === p.mainFrame()) {
//                 const targetUrl = request.url().toLowerCase();
//                 const adKeywords = ['popads', 'exoclick', 'adsterra', 'onclickads', 'jerkmate', 'adrevenue', 'fanduel', 'bet', 'casino'];
//                 if (adKeywords.some(keyword => targetUrl.includes(keyword))) {
//                     request.abort().catch(()=>{});
//                     return;
//                 }
//             }

//             if (url.includes('popads') || url.includes('exoclick') || url.includes('adsterra') || url.includes('onclickads') || url.includes('jerkmate') || url.includes('adrevenue') || url.includes('fanduel') || url.includes('doubleclick') || (type === 'script' && (url.includes('analytics') || url.includes('tracking') || url.includes('ad-delivery') || url.includes('pop') || url.includes('zone')))) {
//                 request.abort().catch(()=>{});
//             } else {
//                 request.continue().catch(()=>{});
//             }
//         });
//     } catch (e) {}
// }

// async function applyPreloadFirewall(p) {
//     if (!p) return;
//     try {
//         await p.evaluateOnNewDocument(() => {
//             const originalAttachShadow = Element.prototype.attachShadow;
//             Element.prototype.attachShadow = function(init) {
//                 if (init && init.mode === 'closed') init.mode = 'open'; 
//                 const shadowRoot = originalAttachShadow.call(this, init);
//                 const observer = new MutationObserver(() => {
//                     const adElements = shadowRoot.querySelectorAll('in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"], [src*="adexchangerapid"]');
//                     if (adElements.length > 0) { this.remove(); }
//                 });
//                 observer.observe(shadowRoot, { childList: true, subtree: true });
//                 return shadowRoot;
//             };
//             Element.prototype.attachShadow.toString = function() { return "function attachShadow() { [native code] }"; };
//             window.alert = function() {}; window.confirm = function() { return true; }; window.prompt = function() { return null; }; window.open = function() { return null; };
//             Object.defineProperty(window, 'onbeforeunload', { configurable: true, get: function() { return null; }, set: function() { return null; } });
//             document.addEventListener('click', (e) => {
//                 const target = e.target;
//                 if (target && (target.tagName === 'A' || target.closest('a'))) {
//                     const link = target.tagName === 'A' ? target : target.closest('a');
//                     if (link.href && !link.href.includes(window.location.hostname) && !link.href.includes('javascript')) {
//                         e.preventDefault(); e.stopPropagation(); return false;
//                     }
//                 }
//             }, true);

//             const style = document.createElement('style');
//             // FIX 1: Pichli baar wali opacity: 0 hata di taake video fullscreen ho sake
//             style.textContent = `html, body { background-color: #000000 !important; overflow: hidden !important; } in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"] { display: none !important; opacity: 0 !important; pointer-events: none !important; }`;
//             document.documentElement.appendChild(style);

//             // FIX 2: Naya URL khulte hi puri website ke upar Instant Black Shield laga di
//             if (window.self === window.top) {
//                 const observer = new MutationObserver(() => {
//                     if (document.body && !document.getElementById('instant-black-shield')) {
//                         const shield = document.createElement('div');
//                         shield.id = 'instant-black-shield';
//                         shield.style.cssText = 'position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; background-color: #000000 !important; z-index: 2147483646 !important;';
//                         document.documentElement.appendChild(shield);
//                         observer.disconnect();
//                     }
//                 });
//                 observer.observe(document.documentElement, { childList: true, subtree: true });
//             }
//         });
//     } catch (e) {}
// }

// // =========================================================================================
// // 🛡️ UI OVERLAYS
// // =========================================================================================
// async function showLoadingUI(page, title, sub) {
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return; // 🛑 Empty URL par Reconnecting/Loading spinners block kar do
//     try {
//         await page.evaluate((t, s) => {
//             if (window.self !== window.top) return;
//             let overlay = document.getElementById('smart-stream-overlay');
//             if (overlay) {
//                 const titleEl = overlay.querySelector('.stream-title');
//                 const subEl = overlay.querySelector('.stream-sub');
//                 if (titleEl) titleEl.innerHTML = t;
//                 if (subEl) subEl.innerHTML = s;
//                 overlay.style.setProperty('display', 'flex', 'important');
//                 overlay.style.setProperty('opacity', '1', 'important');
//                 overlay.style.setProperty('z-index', '2147483647', 'important');
//             } else {
//                 overlay = document.createElement('div');
//                 overlay.id = 'smart-stream-overlay';
//                 overlay.innerHTML = `
//                     <style>
//                         #smart-stream-overlay { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; background: #000000 !important; z-index: 2147483647 !important; display: flex !important; flex-direction: column !important; justify-content: center !important; align-items: center !important; color: #ffffff !important; font-family: -apple-system, BlinkMacSystemFont, sans-serif !important; pointer-events: all !important; }
//                         .stream-spinner { width: 80px; height: 80px; border: 6px solid rgba(255, 255, 255, 0.1); border-top: 6px solid #e50914; border-radius: 50%; animation: spin-overlay 1s linear infinite; margin-bottom: 25px; box-shadow: 0 0 25px rgba(229, 9, 20, 0.4); }
//                         .progress-container { width: 300px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 10px; margin-bottom: 30px; overflow: hidden; position: relative; }
//                         .progress-bar-fill { width: 100%; height: 100%; background: linear-gradient(90deg, #e50914, #ff4d4d); position: absolute; left: -100%; animation: shift-progress 2s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
//                         @keyframes spin-overlay { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
//                         @keyframes shift-progress { 0% { left: -100%; } 50% { left: 0; } 100% { left: 100%; } }
//                         .stream-title { font-size: 36px !important; font-weight: 800 !important; letter-spacing: 3px !important; margin-bottom: 15px !important; text-transform: uppercase !important; text-shadow: 0px 4px 10px rgba(0,0,0,0.8) !important; }
//                         .stream-sub { font-size: 20px !important; color: #cccccc !important; text-align: center !important; line-height: 1.6 !important; }
//                     </style>
//                     <div class="stream-spinner"></div>
//                     <div class="progress-container"><div class="progress-bar-fill"></div></div>
//                     <div class="stream-title">${t}</div>
//                     <div class="stream-sub">${s}</div>
//                 `;
//                 document.documentElement.appendChild(overlay);
//             }
//         }, title, sub);
//     } catch (e) {}
// }

// async function hideLoadingUI(page) {
//     try {
//         await page.evaluate(() => {
//             // FIX 3: Jab video ready ho jaye, toh Spinner aur Black Shield dono ko aik sath hata do
//             const overlays = document.querySelectorAll('#smart-stream-overlay, #instant-black-shield');
//             overlays.forEach(overlay => overlay.remove());
//         });
//     } catch (e) {}
// }

// function setupOBSConfig() {
//     const obsDir = path.join(os.homedir(), '.config', 'obs-studio');
//     const profilesDir = path.join(obsDir, 'basic', 'profiles', 'Untitled');
//     const scenesDir = path.join(obsDir, 'basic', 'scenes');

//     fs.mkdirSync(profilesDir, { recursive: true }); fs.mkdirSync(scenesDir, { recursive: true });

//     fs.writeFileSync(path.join(obsDir, 'global.ini'), `[General]\nLicenseAccepted=true\n[BasicWindow]\nShowAutoConfig=false\nWarned=true\n[OBSWebSocket]\nServerEnabled=true\nServerPort=4455\nServerPassword=secret\n`);
    
//     fs.writeFileSync(path.join(profilesDir, 'basic.ini'), `[General]
// Name=Untitled
// [Video]
// BaseCX=${RES_W}
// BaseCY=${RES_H}
// OutputCX=${RES_W}
// OutputCY=${RES_H}
// FPSCommon=30
// [Output]
// Mode=Advanced
// [AdvOut]
// TrackIndex=1
// RecType=Standard
// Encoder=obs_x264
// [obs_x264]
// bitrate=${BITRATE}
// keyint_sec=2
// preset=ultrafast
// profile=main
// tune=zerolatency
// `);

//     let rtmpServer = ""; let streamKey = "";
//     if (YT_KEY && YT_KEY.trim() !== '') {
//         rtmpServer = "rtmp://a.rtmp.youtube.com/live2/"; streamKey = YT_KEY.trim();
//         console.log(`[🚀] TARGET PLATFORM: YOUTUBE`);
//     } else if (FB_KEY && FB_KEY.trim() !== '') {
//         rtmpServer = "rtmps://live-api-s.facebook.com:443/rtmp/"; streamKey = FB_KEY.trim(); 
//         console.log(`[🚀] TARGET PLATFORM: FACEBOOK`);
//     } else {
//         console.log(`[❌] ERROR: Kam az kam ek Stream Key (YouTube ya Facebook) daalna zaroori hai!`);
//         process.exit(1);
//     }

//     const serviceJson = { "settings": { "server": rtmpServer, "key": streamKey }, "type": "rtmp_custom" };
//     fs.writeFileSync(path.join(profilesDir, 'service.json'), JSON.stringify(serviceJson, null, 2));

//     const sceneJson = {
//         "current_scene": "WaitingScene", "current_program_scene": "WaitingScene", "name": "Untitled",
//         "scene_order": [{"name": "WaitingScene"}, {"name": "MainScene"}],
//         "sources": [
//             { "id": "xshm_input", "name": "Screen", "settings": { "show_cursor": false } },
//             { "id": "pulse_output_capture", "name": "Audio", "settings": {} },
//             { "id": "scene", "name": "MainScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true}, {"name": "Audio", "id": 2, "visible": true} ] } },
//             { "id": "scene", "name": "WaitingScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true} ] } }
//         ]
//     };
//     fs.writeFileSync(path.join(scenesDir, 'Untitled.json'), JSON.stringify(sceneJson, null, 2));
// }

// async function forcePlayerFullscreen(p) {
//     if (!p) return;
//     try {
//         await p.evaluate(() => {
//             document.documentElement.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('overflow', 'hidden', 'important');
//             document.documentElement.style.setProperty('overflow', 'hidden', 'important');

//             let iframes = Array.from(document.querySelectorAll('iframe'));
//             let mainIframe = null; let maxScore = -1;
//             iframes.forEach(ifr => {
//                 let w = ifr.clientWidth; let h = ifr.clientHeight; let area = w * h;
//                 if (area < 5000) return; let score = area;
//                 if (ifr.hasAttribute('allowfullscreen') || ifr.hasAttribute('webkitallowfullscreen')) score += 10000000;
//                 if (h > w) score = -1;
//                 if (score > maxScore) { maxScore = score; mainIframe = ifr; }
//             });

//             if (mainIframe) {
//                 iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                 mainIframe.style.setProperty('position', 'fixed', 'important');
//                 mainIframe.style.setProperty('top', '0px', 'important');
//                 mainIframe.style.setProperty('left', '0px', 'important');
//                 mainIframe.style.setProperty('width', '100vw', 'important');
//                 mainIframe.style.setProperty('height', '100vh', 'important');
//                 mainIframe.style.setProperty('z-index', '2147483645', 'important'); 
//                 mainIframe.style.setProperty('background-color', 'black', 'important');
//                 mainIframe.style.setProperty('border', 'none', 'important');
//                 mainIframe.style.setProperty('opacity', '1', 'important');
//                 mainIframe.style.setProperty('display', 'block', 'important');
//                 mainIframe.style.setProperty('visibility', 'visible', 'important');
//             }

//             const junkClasses = '.chat, #chat, header, footer, .sidebar, .banner, .ads, [class*="overlay"]:not(#smart-stream-overlay):not(#stream-recovery-overlay):not(#sport4u-watermark):not(#sport4u-black-overlay):not(#sport4u-random-pic):not(#sport4u-video-overlay)';
//             document.querySelectorAll(junkClasses).forEach(el => { try { el.remove(); } catch(e){ el.style.setProperty('display', 'none', 'important'); } });
//         });
//     } catch(e) {}
// }

// async function waitForActiveVisualReady(p) {
//     // 🟢 Agar black screen hai toh video dhundhne ka 20s wait bypass kar do
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return true; 
    
//     if (!p) return false;
//     let readyCount = 0;
//     for (let i = 0; i < 40; i++) { // Max 20 seconds
//         try {
//             const framePromises = p.frames().map(async (frame) => {
//                 if (frame.isDetached()) return false;
//                 try {
//                     return await frame.evaluate(() => {
//                         const v = document.querySelector('video:not(#sport4u-video-overlay)');
//                         return (v && !v.paused && v.currentTime > 0);
//                     });
//                 } catch(err) { return false; }
//             });
            
//             const results = await Promise.all(framePromises);
//             const isReady = results.some(r => r === true);
            
//             if (isReady) readyCount++; else readyCount = 0;
//             if (readyCount >= 3) return true; // 3 baar tasalli karega
//         } catch(e) {}
//         await new Promise(r => setTimeout(r, 500));
//     }
//     return false;
// }

// async function triggerSmartUnmute(p) {
//     for (const frame of p.frames()) {
//         try {
//             if (frame.isDetached()) continue;
//             await frame.evaluate(() => {
//                 const potentialElements = Array.from(document.querySelectorAll('button, div, span, a, i'));
//                 potentialElements.forEach(el => {
//                     const text = (el.innerText || el.textContent || '').trim().toUpperCase();
//                     const onClickStr = (el.getAttribute('onclick') || '').toLowerCase();
//                     const matchesText = text.includes('UNMUTE') || text.includes('MUTE ME') || text.includes('STREAM UNMUTE') || text.includes('AUDIO');
//                     const matchesJS = onClickStr.includes('unmute') || onClickStr.includes('volume') || onClickStr.includes('audio');
//                     if (matchesText || matchesJS) {
//                         const rect = el.getBoundingClientRect();
//                         const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';
//                         if (isVisible) { try { el.click(); } catch(e) {} try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } catch(e) {} }
//                     }
//                 });
//                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(media => { if (media.muted) { media.muted = false; media.volume = 1.0; } });
//             }).catch(() => {});
//         } catch (e) {}
//     }
// }

// async function initializeVideo(p, startMuted) {
//     if (!p) return;
    
//     // 🔴 FIX 1: Agar YAML mein audio OFF hai, toh stream ko permanently mute kar do
//     if (!ENABLE_STREAM_AUDIO) startMuted = true;
    
//     try {
//         if (SERVER_SELECTION !== 'None') {
//             console.log(`[*] Clicking specific Server: ${SERVER_SELECTION}`);
//             let serverClicked = false; let serverAttempts = 0;
//             while (!serverClicked && serverAttempts < 10) { 
//                 serverAttempts++;
//                 try {
//                     const clickSuccess = await p.evaluate((serverName) => {
//                         const buttons = Array.from(document.querySelectorAll('button'));
//                         const targetBtn = buttons.find(b => b.innerText && b.innerText.trim().includes(serverName));
//                         if (targetBtn) { targetBtn.click(); return true; }
//                         return false;
//                     }, SERVER_SELECTION);
//                     if (clickSuccess) { serverClicked = true; await new Promise(r => setTimeout(r, 2000)); await p.bringToFront(); } 
//                     else await new Promise(r => setTimeout(r, 2000));
//                 } catch (err) { await new Promise(r => setTimeout(r, 2000)); }
//             }
//         }

//         console.log('[*] Checking if Video is Autoplaying or Needs a Play Button...');
//         let isVideoPlaying = false; let attempts = 0;

//         while (!isVideoPlaying && attempts < 15) {
//             for (const frame of p.frames()) {
//                 try {
//                     if (frame.isDetached()) continue;
//                     const autoPlayed = await frame.evaluate(() => {
//                         let playing = false;
//                         document.querySelectorAll('video:not(#sport4u-video-overlay)').forEach(v => { 
//                             if (v.clientWidth > 50) { 
//                                 // 🟢 KING1 FIX: Force Unmute & Play aggressive check
//                                 if (v.paused) {
//                                     v.muted = false;
//                                     v.volume = 1.0;
//                                     v.play().catch(()=>{}); 
//                                 }
//                                 if (!v.paused && v.currentTime > 0) {
//                                     v.muted = false; 
//                                     v.volume = 1.0; 
//                                     playing = true; 
//                                 }
//                             } 
//                         });
//                         return playing;
//                     });
//                     if (autoPlayed) { isVideoPlaying = true; break; }

//                     const playBtn = await frame.$('.jw-icon-display[aria-label="Play"], button[data-plyr="play"], .vjs-big-play-button, [class*="unmute"], .fp-play, .play-wrapper, #play-btn'); // Added generic classes
//                     if (playBtn) {
//                         const isVisible = await frame.evaluate(el => { const style = window.getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'; }, playBtn);
//                         if (isVisible) { await frame.evaluate(el => el.click(), playBtn); await new Promise(r => setTimeout(r, 3000)); isVideoPlaying = true; break; }
//                     }
//                 } catch (err) {}
//             }
//             if (!isVideoPlaying) await new Promise(r => setTimeout(r, 2000));
//             attempts++;
//         }

//         console.log('[*] Scanning for Exact Real Video Player...');
//         let targetFrame = null;
//         for (const frame of p.frames()) {
//             try { const isRealLiveStream = await frame.evaluate(() => { const vid = document.querySelector('video:not(#sport4u-video-overlay)'); return vid && vid.clientWidth > 50 && vid.clientHeight > 50; }); if (isRealLiveStream) { targetFrame = frame; break; } } catch (e) { }
//         }

//         await forcePlayerFullscreen(p);

//         await p.evaluate(() => {
//             setInterval(() => {
//                 try {
//                     let iframes = Array.from(document.querySelectorAll('iframe'));
//                     let mainIframe = iframes.find(ifr => ifr.style.width === '100vw' && ifr.style.height === '100vh');
//                     if (mainIframe) {
//                         iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                     }
//                 } catch (err) {}
//             }, 500); 
//         }).catch(() => {});


//        if(targetFrame) {
//             await targetFrame.evaluate((muteVideo) => {
//                 window.isStreamMuted = muteVideo; 

//                 // 🎙️ ZERO-BUZZ DEEP VOICE CHANGER (Smooth Windowed Pitch + Deep Formant Shift)
//                 function applyDeepVoiceChanger(mediaEl) {
//                     if (mediaEl.dataset.voiceChanged === 'true') return;
//                     try {
//                         const AudioCtx = window.AudioContext || window.webkitAudioContext;
//                         if (!AudioCtx) return;
//                         if (!window._customAudioCtx) window._customAudioCtx = new AudioCtx();
//                         const ctx = window._customAudioCtx;
//                         if (ctx.state === 'suspended') ctx.resume();

//                         const source = ctx.createMediaElementSource(mediaEl);

//                         // 1. Sub-Rumbler Highpass (55Hz se niche ki fizool gungunahat/buzz hatane ke liye)
//                         const subClean = ctx.createBiquadFilter();
//                         subClean.type = 'highpass';
//                         subClean.frequency.value = 60;

//                         // 2. Smooth Windowed Pitch Shifter (Zero Click/Buzz using Raised-Cosine Crossfade)
//                         const sampleRate = ctx.sampleRate;
//                         const grainSize = 2048; // ~42ms zero-lag window
//                         const pitchRatio = 0.78; // 22% Deeper/Moti Aawaz (1.0 = normal, 0.78 = deep heavy voice)

//                         const pitchNode = ctx.createScriptProcessor(grainSize, 1, 1);
//                         const bufferLen = grainSize * 4;
//                         const delayBuffer = new Float32Array(bufferLen);
//                         let writeIndex = 0;
//                         let phase1 = 0;
//                         let phase2 = 0.5;
//                         const phaseStep = (1.0 - pitchRatio) / grainSize;

//                         pitchNode.onaudioprocess = function(e) {
//                             const input = e.inputBuffer.getChannelData(0);
//                             const output = e.outputBuffer.getChannelData(0);

//                             for (let i = 0; i < input.length; i++) {
//                                 delayBuffer[writeIndex] = input[i];

//                                 // Dual rotating read pointers
//                                 phase1 += phaseStep;
//                                 if (phase1 >= 1.0) phase1 -= 1.0;
//                                 if (phase1 < 0.0) phase1 += 1.0;

//                                 phase2 = phase1 + 0.5;
//                                 if (phase2 >= 1.0) phase2 -= 1.0;

//                                 const delay1 = phase1 * grainSize;
//                                 const delay2 = phase2 * grainSize;

//                                 // Linear interpolation for smooth audio reading (no metallic buzz)
//                                 let readPos1 = writeIndex - delay1;
//                                 if (readPos1 < 0) readPos1 += bufferLen;
//                                 const idx1 = Math.floor(readPos1);
//                                 const frac1 = readPos1 - idx1;
//                                 const sample1 = delayBuffer[idx1] * (1 - frac1) + delayBuffer[(idx1 + 1) % bufferLen] * frac1;

//                                 let readPos2 = writeIndex - delay2;
//                                 if (readPos2 < 0) readPos2 += bufferLen;
//                                 const idx2 = Math.floor(readPos2);
//                                 const frac2 = readPos2 - idx2;
//                                 const sample2 = delayBuffer[idx2] * (1 - frac2) + delayBuffer[(idx2 + 1) % bufferLen] * frac2;

//                                 // Smooth Hann Window Crossfade (Jump par aawaz 0 hoti hai, isliye 0% Buzz!)
//                                 const win1 = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phase1));
//                                 const win2 = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phase2));

//                                 output[i] = (sample1 * win1) + (sample2 * win2);
//                                 writeIndex = (writeIndex + 1) % bufferLen;
//                             }
//                         };

//                         // 3. Chest Resonance Boost (Aawaz mein mardana bhaari-pan laane ke liye)
//                         const chestBoost = ctx.createBiquadFilter();
//                         chestBoost.type = 'peaking';
//                         chestBoost.frequency.value = 165;
//                         chestBoost.Q.value = 1.2;
//                         chestBoost.gain.value = 5; // Clean +5dB chest warmth

//                         // 4. Vocal Formant Shift (Original commentator ki pehchan/timbre badalne ke liye)
//                         const formantCut = ctx.createBiquadFilter();
//                         formantCut.type = 'peaking';
//                         formantCut.frequency.value = 2400;
//                         formantCut.Q.value = 1.5;
//                         formantCut.gain.value = -6;

//                         // 5. Smooth High-Cut (Sharp robotic edges hatane ke liye)
//                         const highCut = ctx.createBiquadFilter();
//                         highCut.type = 'lowpass';
//                         highCut.frequency.value = 3800;

//                         // 6. Broadcast Limiter/Compressor (Aawaz phatne ya clip hone se bachane ke liye)
//                         const compressor = ctx.createDynamicsCompressor();
//                         compressor.threshold.value = -16;
//                         compressor.knee.value = 20;
//                         compressor.ratio.value = 6;
//                         compressor.attack.value = 0.003;
//                         compressor.release.value = 0.150;

//                         // Connect Full Pipeline -> Output
//                         source.connect(subClean);
//                         subClean.connect(pitchNode);
//                         pitchNode.connect(chestBoost);
//                         chestBoost.connect(formantCut);
//                         formantCut.connect(highCut);
//                         highCut.connect(compressor);
//                         compressor.connect(ctx.destination);

//                         // Memory Garbage Collection se bachane ke liye global reference save karein
//                         window._activePitchNode = pitchNode;

//                         mediaEl.dataset.voiceChanged = 'true';
//                         console.log('[🎙️] Crystal-Clear Deep Voice Changer Activated (0% Buzz, 100% Sync)');
//                     } catch (err) {}
//                 }

//                 setInterval(() => {
//                     try {
//                         const style = document.createElement('style');
//                         style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//                         document.head.appendChild(style);

//                         const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         let realVideo = null;

//                         mediaElements.forEach(media => { 
//                             media.muted = window.isStreamMuted; 
//                             media.volume = window.isStreamMuted ? 0.0 : 1.0; 
//                             if (!window.isStreamMuted) {
//                                 applyDeepVoiceChanger(media);
//                                 if (window._customAudioCtx && window._customAudioCtx.state === 'suspended') {
//                                     window._customAudioCtx.resume().catch(()=>{});
//                                 }
//                             }
//                         });
//                         if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//                         for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//                         if (!realVideo && videos.length > 0) realVideo = videos[0];

//                         if (realVideo) { 
//                             let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//                             playerWrap.style.setProperty('position', 'fixed', 'important');
//                             playerWrap.style.setProperty('top', '0px', 'important');
//                             playerWrap.style.setProperty('left', '0px', 'important');
//                             playerWrap.style.setProperty('width', '100vw', 'important');
//                             playerWrap.style.setProperty('height', '100vh', 'important');
//                             playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//                             playerWrap.style.setProperty('background-color', 'black', 'important');
//                             playerWrap.style.setProperty('opacity', '1', 'important');
//                             playerWrap.style.setProperty('visibility', 'visible', 'important');
//                             playerWrap.style.setProperty('display', 'block', 'important');
//                             if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//                             realVideo.style.setProperty('object-fit', 'contain', 'important');
//                         }
//                     } catch(err) {}
//                 }, 500); 
//             }, startMuted).catch(() => {});
//         }

        
//         // =================== 1 : work but very hard pitch ==============
        
//         // if(targetFrame) {
//         //     await targetFrame.evaluate((muteVideo) => {
//         //         window.isStreamMuted = muteVideo; 

//         //         // 🎙️ ZERO-LATENCY DEEP VOICE CHANGER (Moti Aawaz + Anti-Match DSP)
//         //         function applyDeepVoiceChanger(mediaEl) {
//         //             if (mediaEl.dataset.voiceChanged === 'true') return;
//         //             try {
//         //                 const AudioCtx = window.AudioContext || window.webkitAudioContext;
//         //                 if (!AudioCtx) return;
//         //                 if (!window._customAudioCtx) window._customAudioCtx = new AudioCtx();
//         //                 const ctx = window._customAudioCtx;
//         //                 if (ctx.state === 'suspended') ctx.resume();

//         //                 const source = ctx.createMediaElementSource(mediaEl);

//         //                 // 1. Real-Time Pitch Shifter (Jungle-style Dual Delay Line - 0ms Sync Lag!)
//         //                 const bufferTime = 0.080;
//         //                 const fadeTime = 0.035;
//         //                 const shiftRatio = -0.22; // -22% Pitch Drop (Moti/Bhaari Aawaz)

//         //                 const mod1 = ctx.createOscillator();
//         //                 const mod2 = ctx.createOscillator();
//         //                 const modGain1 = ctx.createGain();
//         //                 const modGain2 = ctx.createGain();
//         //                 const delay1 = ctx.createDelay(1.0);
//         //                 const delay2 = ctx.createDelay(1.0);
//         //                 const fade1 = ctx.createGain();
//         //                 const fade2 = ctx.createGain();
//         //                 const mix = ctx.createGain();

//         //                 // Sawtooth waves for continuous real-time pitch shifting without changing video speed
//         //                 const freq = 1 / (bufferTime - fadeTime);
//         //                 mod1.type = 'sawtooth';
//         //                 mod2.type = 'sawtooth';
//         //                 mod1.frequency.value = freq;
//         //                 mod2.frequency.value = freq;

//         //                 modGain1.gain.value = -shiftRatio * (bufferTime / 2);
//         //                 modGain2.gain.value = -shiftRatio * (bufferTime / 2);

//         //                 delay1.delayTime.value = bufferTime / 2;
//         //                 delay2.delayTime.value = bufferTime / 2;

//         //                 mod1.connect(modGain1);
//         //                 mod2.connect(modGain2);
//         //                 modGain1.connect(delay1.delayTime);
//         //                 modGain2.connect(delay2.delayTime);

//         //                 source.connect(delay1);
//         //                 source.connect(delay2);
//         //                 delay1.connect(fade1);
//         //                 delay2.connect(fade2);

//         //                 fade1.gain.value = 0.55;
//         //                 fade2.gain.value = 0.55;

//         //                 fade1.connect(mix);
//         //                 fade2.connect(mix);

//         //                 mod1.start(0);
//         //                 mod2.start(ctx.currentTime + (bufferTime - fadeTime) / 2);

//         //                 // 2. Heavy Bass Boost (Aawaz ko aur bhaari aur deep banane ke liye)
//         //                 const bassBoost = ctx.createBiquadFilter();
//         //                 bassBoost.type = 'lowshelf';
//         //                 bassBoost.frequency.value = 220;
//         //                 bassBoost.gain.value = 8; // +8dB Heavy Bass

//         //                 // 3. High-Cut Warmth Filter (Patli aawaz aur robotic hiss hatane ke liye)
//         //                 const highCut = ctx.createBiquadFilter();
//         //                 highCut.type = 'lowpass';
//         //                 highCut.frequency.value = 3400;

//         //                 // 4. Dynamics Compressor (Volume barabar aur clear rakhne ke liye)
//         //                 const compressor = ctx.createDynamicsCompressor();
//         //                 compressor.threshold.value = -20;
//         //                 compressor.knee.value = 30;
//         //                 compressor.ratio.value = 8;
//         //                 compressor.attack.value = 0.005;
//         //                 compressor.release.value = 0.150;

//         //                 // Connect Full Pipeline -> Output
//         //                 mix.connect(bassBoost);
//         //                 bassBoost.connect(highCut);
//         //                 highCut.connect(compressor);
//         //                 compressor.connect(ctx.destination);

//         //                 mediaEl.dataset.voiceChanged = 'true';
//         //                 console.log('[🎙️] Deep Voice Changer Activated (100% Sync Locked)');
//         //             } catch (err) {
//         //                 // Fallback: Agar CORS ki wajah se WebAudio block ho, toh micro pitch/formant lagao
//         //                 try {
//         //                     mediaEl.preservesPitch = false;
//         //                     mediaEl.mozPreservesPitch = false;
//         //                     mediaEl.webkitPreservesPitch = false;
//         //                 } catch(e) {}
//         //             }
//         //         }

//         //         setInterval(() => {
//         //             try {
//         //                 const style = document.createElement('style');
//         //                 style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//         //                 document.head.appendChild(style);

//         //                 const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//         //                 const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//         //                 let realVideo = null;

//         //                 mediaElements.forEach(media => { 
//         //                     media.muted = window.isStreamMuted; 
//         //                     media.volume = window.isStreamMuted ? 0.0 : 1.0; 
//         //                     if (!window.isStreamMuted) {
//         //                         applyDeepVoiceChanger(media);
//         //                         if (window._customAudioCtx && window._customAudioCtx.state === 'suspended') {
//         //                             window._customAudioCtx.resume().catch(()=>{});
//         //                         }
//         //                     }
//         //                 });
//         //                 if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//         //                 for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//         //                 if (!realVideo && videos.length > 0) realVideo = videos[0];

//         //                 if (realVideo) { 
//         //                     let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//         //                     playerWrap.style.setProperty('position', 'fixed', 'important');
//         //                     playerWrap.style.setProperty('top', '0px', 'important');
//         //                     playerWrap.style.setProperty('left', '0px', 'important');
//         //                     playerWrap.style.setProperty('width', '100vw', 'important');
//         //                     playerWrap.style.setProperty('height', '100vh', 'important');
//         //                     playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//         //                     playerWrap.style.setProperty('background-color', 'black', 'important');
//         //                     playerWrap.style.setProperty('opacity', '1', 'important');
//         //                     playerWrap.style.setProperty('visibility', 'visible', 'important');
//         //                     playerWrap.style.setProperty('display', 'block', 'important');
//         //                     if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//         //                     realVideo.style.setProperty('object-fit', 'contain', 'important');
//         //                 }
//         //             } catch(err) {}
//         //         }, 500); 
//         //     }, startMuted).catch(() => {});
//         // }

//     } catch (e) { }

//     // FIX: Smart Unmute tab hi chalega jab YAML mein Audio ON ho
//     if (!startMuted && ENABLE_STREAM_AUDIO) { await triggerSmartUnmute(p); await new Promise(r => setTimeout(r, 1000)); }
    
//     // INJECT ALL OVERLAYS NOW
//     await applyAllOverlays(p);
// }

// async function checkPageStatus(p) {
//     if (!p) return { status: 'DEAD' };
    
//     // 🟢 Agar empty URL hai toh isko hamesha HEALTHY declare karo taake Watchdog page ko refresh ya reload na kare
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) {
//         return { status: 'HEALTHY', currentTime: Date.now() / 1000, decodedFrames: 1000 };
//     }

//     try {
//         // Saare iframes ko ek sath check karne ki logic (Parallel Promises)
//         const framePromises = p.frames().map(async (frame) => {
//             if (frame.isDetached()) return null;
//             try {
//                 return await Promise.race([
//                     frame.evaluate(() => {
//                         const bodyText = document.body ? document.body.innerText.toLowerCase() : "";
//                         if (bodyText.includes("stream error") || bodyText.includes("stream unavailable") || bodyText.includes("404") || bodyText.includes("domain is blocked") || bodyText.includes("error: forbidden")) {
//                             return { status: 'CRITICAL_ERROR' };
//                         }
                        
//                         // Video dhundne ki ninja technique
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         for (let v of videos) {
//                             if (v.clientWidth > 10 || !v.paused) {
//                                 let frames = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : (v.webkitDecodedFrameCount || 0);
//                                 return { status: 'HEALTHY', currentTime: v.currentTime, decodedFrames: frames };
//                             }
//                         }
//                         return null;
//                     }),
//                     new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 2000))
//                 ]);
//             } catch (err) { return null; }
//         });

//         const results = await Promise.all(framePromises);
        
//         // Agar kisi ek iframe mein bhi video mil gayi toh HEALTHY return kar do
//         for (let res of results) {
//             if (res && res.status === 'CRITICAL_ERROR') return res;
//             if (res && res.status === 'HEALTHY') return res;
//         }
        
//         return { status: 'LOADING_OR_DEAD' }; 
//     } catch (e) { return { status: 'DEAD' }; }
// }
// // =========================================================================================
// // 🔄 SINGLE-SYSTEM WATCHDOG
// // =========================================================================================
// async function startWatchdog() {
//     let lastTime = -1; 
//     let lastDecodedFrames = -1; 
//     let frozenTimestamp = Date.now();
//     let ticks = 0; let setupTime = Date.now(); 
//     let isWarmup = true; const WARMUP_MS = 15000; 
//     let strikes = 0; 
//     let streamStartTime = Date.now();

//     while (true) {
//         if (!browser || !browser.isConnected()) {
//             console.log('\n[🚨] BROWSER DISCONNECTED -> RESTARTING SYSTEM');
//             return; 
//         }

//         let currentUrlStr = urlList[currentUrlIndex].url;
//         let activeStatus = await checkPageStatus(page);

//         if (phaseEndTime && Date.now() >= phaseEndTime) {
//             if (currentPhaseIndex + 1 < phases.length) {
//                 console.log(`\n[⏰] PHASE TIME UP! Switching to Next Phase...`);
//                 currentPhaseIndex++; urlList = phases[currentPhaseIndex].urls; currentUrlIndex = 0;
//                 currentUrlStr = urlList[currentUrlIndex].url;
//                 phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//                 activeStatus.status = 'PHASE_CHANGE'; 
//             } else { phaseEndTime = null; }
//         }

//         if (activeStatus.status === 'DEAD' || activeStatus.status === 'CRITICAL_ERROR' || activeStatus.status === 'LOADING_OR_DEAD') {
//             strikes++;
//             if (strikes < 5) {
//                 console.log(`[⚠️] WARNING: Stream reported ${activeStatus.status} (Strike ${strikes}/5). Verifying...`);
//                 await new Promise(r => setTimeout(r, 2000));
//                 continue; 
//             } else {
//                 activeStatus.status = 'DEAD'; 
//             }
//         } else {
//             strikes = 0; 
//         }

//         if (activeStatus.status === 'HEALTHY' && !isWarmup) {
//             let elapsedMs = Date.now() - streamStartTime;
//             let isExempted = NO_REFRESH_DOMAINS.some(domain => currentUrlStr.includes(domain));
//             if (elapsedMs > FORCE_REFRESH_MS && !isExempted) { activeStatus.status = 'FORCE_REFRESH'; }
//         }

//         if (activeStatus.status === 'HEALTHY') {
//             let isTimeStuck = (lastTime !== -1 && activeStatus.currentTime === lastTime && lastDecodedFrames === activeStatus.decodedFrames);
            
//             if (isTimeStuck) {
//                 // 🛡️ PATIENCE BOOST: 20 seconds tak buffer/freeze bardasht karega!
//                 if (Date.now() - frozenTimestamp > 20000) { activeStatus.status = 'FROZEN'; }
//             } else {
//                 lastTime = activeStatus.currentTime; 
//                 lastDecodedFrames = activeStatus.decodedFrames; 
//                 frozenTimestamp = Date.now();
                
//                 await hideLoadingUI(page); 
//                 for (const frame of page.frames()) {
//                     try { 
//                         if (!frame.isDetached()) { 
//                             frame.evaluate((audioOn) => { 
//                                 window.isStreamMuted = !audioOn; 
//                                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(m => { m.muted = !audioOn; m.volume = audioOn ? 1.0 : 0.0; }); 
//                             }, ENABLE_STREAM_AUDIO).catch(()=>{}); 
//                         } 
//                     } catch(e) {}
//                 }
//             }
//         }

//         ticks++;
//         if (ticks === 1 || ticks % 15 === 0) {
//             console.log(`\n==================================================`);
//             console.log(`[💓] STREAM HEARTBEAT: Status is ${activeStatus.status} | Time: ${activeStatus.currentTime !== undefined ? activeStatus.currentTime.toFixed(1) + 's' : 'N/A'} | Frames: ${activeStatus.decodedFrames !== undefined ? activeStatus.decodedFrames : 'N/A'}`);
//             console.log(`[▶️] CURRENTLY LIVE   : Server [${currentUrlIndex}] -> ${currentUrlStr}`);
//             console.log(`==================================================\n`);
//         }

//         if (activeStatus.status === 'FROZEN' || activeStatus.status === 'DEAD' || activeStatus.status === 'FORCE_REFRESH' || activeStatus.status === 'PHASE_CHANGE') {
            
//             strikes = 0; 
            
//             if (isWarmup && (Date.now() - setupTime < WARMUP_MS)) { 
//                 console.log(`[⏳] Ignoring ${activeStatus.status} because stream is in WARM-UP phase.`);
//                 await new Promise(r => setTimeout(r, 2000)); continue; 
//             }

//             console.log(`\n[!] ❌ WATCHDOG ACTION: ${activeStatus.status}. RELOADING PAGE...`);
//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch (e) {}

//             if (activeStatus.status !== 'PHASE_CHANGE' && activeStatus.status !== 'FORCE_REFRESH') {
//                 currentUrlIndex = (currentUrlIndex + 1) % urlList.length;
//             }
            
//             currentUrlStr = urlList[currentUrlIndex].url;

//             try { 
//                 await page.goto('about:blank'); 
//                 await showLoadingUI(page, "SWITCHING SERVER", "Connecting to a new stream...");
//             } catch(e) {}
            
//             try {
//                 await page.goto(currentUrlStr, { waitUntil: 'domcontentloaded', timeout: 60000 });
//                 await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
                
//                 await initializeVideo(page, false); 
                
//                 const activeVisualReady = await waitForActiveVisualReady(page);
//                 if (activeVisualReady) await hideLoadingUI(page);
//             } catch(e) { console.log(`[❌] Navigation Failed. Retrying next tick.`); }
            
//             setupTime = Date.now(); isWarmup = true; streamStartTime = Date.now(); 
//             lastTime = -1; lastDecodedFrames = -1; frozenTimestamp = Date.now();

//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {}
//         } 
//         await new Promise(r => setTimeout(r, 2000)); 
//     }
// }

// async function startDirectStreaming() {
//     console.log(`[*] Starting OBS Studio...`); setupOBSConfig();
//     obsProcess = spawn('obs', ['--startstreaming', '--minimize-to-tray']);
    
//     obsProcess.stdout.on('data', (data) => console.log(`[OBS]: ${data.toString().trim()}`));
//     obsProcess.stderr.on('data', (data) => {
//         const msg = data.toString().trim(); if (msg.includes('error') || msg.includes('fail')) console.log(`[OBS Error]: ${msg}`);
//     });

//     if (ENABLE_BACKGROUND_AUDIO) {
//         const bgAudiosInput = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100';
//         const audioConfigs = bgAudiosInput.split(',').map(a => a.trim()).filter(a => a.length > 0);
        
//         for (let config of audioConfigs) {
//             let parts = config.split('::');
//             let audioFile = parts[0].trim();
//             let rawVolume = parts.length > 1 ? parts[1].trim() : '100';
            
//             let tempPath = path.join(process.cwd(), audioFile);
//             if (fs.existsSync(tempPath)) {
//                 let volNumber = parseInt(rawVolume, 10); if (isNaN(volNumber)) volNumber = 100;
//                 let ffplayVolume = volNumber / 100;
//                 let aProc = spawn('ffplay', ['-nodisp', '-loop', '0', '-loglevel', 'warning', '-af', `volume=${ffplayVolume}`, tempPath]);
//                 audioProcesses.push(aProc);
//                 console.log(`[🎵] Playing Background Audio: ${audioFile} at ${volNumber}% volume`);
//             } else {
//                 console.log(`[❌] Background Audio NOT found: ${audioFile}`);
//             }
//         }
//     }

//     console.log('[*] Waiting for OBS to initialize...');
//     await new Promise(r => setTimeout(r, 6000));

//     let isObsConnected = false;
//     for (let attempt = 1; attempt <= 15; attempt++) {
//         try {
//             await Promise.race([obs.connect('ws://127.0.0.1:4455', 'secret'), new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 3000))]);
//             isObsConnected = true; console.log('[+] OBS Connected!'); break;
//         } catch (e) { await new Promise(r => setTimeout(r, 2000)); }
//     }

//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch(e){} }

// // browserArgs = [
// //         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
// //         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
// //         /* 🚨 REMOVED: '--disable-web-security' (This was triggering the fake block) */
// //         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
// //         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
// //         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2,PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies',
// //         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
// //         // 🟢 KING1 FIX: Force Chrome to use the default ALSA audio device (PulseAudio)
// //         '--alsa-output-device=default'
// //     ];

//     browserArgs = [
//         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
//         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
//         '--allow-file-access-from-files', '--disable-web-security', 
//         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
//         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
//         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2,PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies',
//         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
//         '--alsa-output-device=default'
//     ];
//     if (PROXY_ENGINE.includes('Cloudflare')) browserArgs.push('--proxy-server=socks5://127.0.0.1:40000');

//     browser = await createBrowserInstance(browserArgs); 
//     page = (await browser.pages())[0];

//     browser.on('targetcreated', async (target) => { if (target.type() === 'page') { const newPage = await target.page(); setTimeout(async () => { if (newPage && newPage !== page) { try { await newPage.close(); } catch(e) {} } }, 500); } });

//     await setupNetworkAdBlocker(page);
//     await applyPreloadFirewall(page);
//     await page.bringToFront(); 

//     try { await page.goto(urlList[currentUrlIndex].url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) {}
//     await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
//     await initializeVideo(page, false); 
    
//     const activeVisualReady = await waitForActiveVisualReady(page);
//     if (activeVisualReady) await hideLoadingUI(page); 
    
//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {} }

//     console.log(`\n[🎥] INITIAL CAPTURE STATUS: Ready to Broadcast`);
//     phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//     await startWatchdog();
// }

// async function mainLoop() {
//     await loadAllPictures(); // 🖼️ Pehle images net se download kar lo aur memory mein save kar lo
//     while (true) {
//         try { await startDirectStreaming(); } 
//         catch (error) {
//             console.error('\n[🚨] FATAL ENGINE ERROR:', error.message);
//             await cleanup();
//             await new Promise(r => setTimeout(r, 3000));
//         }
//     }
// }

// async function cleanup() {
//     try { await obs.disconnect(); } catch (e) { } 
//     if (browser) { try { await browser.close(); } catch(e) { } browser = null; }
//     if (obsProcess) { try { obsProcess.kill('SIGKILL'); } catch(e) { } obsProcess = null; }
//     if (audioProcesses && audioProcesses.length > 0) { audioProcesses.forEach(ap => { try { ap.kill('SIGKILL'); } catch(e) {} }); audioProcesses = []; }
//     try { execSync('pkill -9 obs || true', { stdio: 'ignore' }); execSync('pkill -9 chrome || true', { stdio: 'ignore' }); execSync('pkill -9 puppeteer || true', { stdio: 'ignore' }); execSync('pkill -9 ffplay || true', { stdio: 'ignore' }); } catch (e) { }
// }

// process.on('SIGINT', async () => { await cleanup(); process.exit(0); });

// const exactDurationMs = parseDurationToMs(process.env.CUSTOM_DURATION || 'None');
// if (exactDurationMs) { setTimeout(async () => { await cleanup(); process.exit(0); }, exactDurationMs); } 
// else {
//     // 🔄 SMART HANDOFF SYSTEM: Naya runner jaldi trigger hoga taake usko setup ka poora time mile
//     setTimeout(() => {
//         try {
//             const targetUrls = process.env.TARGET_URLS || 'https://sport4u.online'; 
//             const quality = process.env.STREAM_QUALITY || '110KBps (Balanced 480p)'; 
//             const server = process.env.SERVER_SELECTION || 'None';
//             const format = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
//             const blackOverlayStatus = process.env.ENABLE_BLACK_OVERLAY || 'OFF'; 
//             const blackOverlayOpacity = process.env.BLACK_OVERLAY_OPACITY || '100';
//             const streamAudioStatus = process.env.ENABLE_STREAM_AUDIO || 'ON';
//             const bgAudioStatus = process.env.ENABLE_BACKGROUND_AUDIO || 'ON'; 
//             const bgAudiosInputStatus = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100'; 
//             const picOverlayStatus = process.env.ENABLE_PIC_OVERLAY || 'OFF'; 
//             const textOverlayStatus = process.env.ENABLE_TEXT_OVERLAY || 'ON';
//             const videoOverlayStatus = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
//             const watermarkIconStatus = process.env.WATERMARK_ICON || 'Football ⚽';
//             const videoPositionStatus = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
//             const videoShowStatus = process.env.VIDEO_SHOW_TIME || '10';
//             const videoHideStatus = process.env.VIDEO_HIDE_TIME || '5';
//             const scoreboardMatchesStatus = process.env.SCOREBOARD_MATCHES || 'OFF';
//             const directVideoUrlStatus = process.env.DIRECT_VIDEO_URL || 'None';
            
//             console.log("[⏳] SMART HANDOFF: Triggering new GitHub Workflow in background...");
//             const cmd = `gh workflow run main.yml -f target_urls="${targetUrls}" -f direct_video_url="${directVideoUrlStatus}" -f youtube_stream_key="${YT_KEY}" -f facebook_stream_key="${FB_KEY}" -f stream_format="${format}" -f stream_quality="${quality}" -f server_selection="${server}" -f proxy_engine="${PROXY_ENGINE}" -f enable_black_overlay="${blackOverlayStatus}" -f black_overlay_opacity="${blackOverlayOpacity}" -f enable_stream_audio="${streamAudioStatus}" -f enable_background_audio="${bgAudioStatus}" -f enable_pic_overlay="${picOverlayStatus}" -f pic_urls="${PIC_URLS_INPUT}" -f enable_text_overlay="${textOverlayStatus}" -f watermark_icon="${watermarkIconStatus}" -f center_power_text="${CENTER_POWER_TEXT}" -f enable_video_overlay="${videoOverlayStatus}" -f video_overlay_position="${videoPositionStatus}" -f video_show_time="${videoShowStatus}" -f video_hide_time="${videoHideStatus}" -f background_audios="${bgAudiosInputStatus}" -f scoreboard_matches="${scoreboardMatchesStatus}" -f custom_duration="None"`;
//             execSync(cmd, { stdio: 'inherit' });
            
//             // 8 Minutes (480000ms) overlap time for new runner setup and OBS takeover
//             setTimeout(async () => { 
//                 console.log("[🔄] Handoff Time! Stopping old stream to let the new runner take over instantly.");
//                 await cleanup(); 
//                 process.exit(0); 
//             }, 480000); 
//         } catch (err) { }
//     }, 21000000); // Trigger at 5 hours 50 minutes (21000000ms)
// }

// mainLoop();





































































// ======================================================= Alhamduallah ALhamdullah Alhamdullah teek taak code 100% =============================







// const puppeteer = require('puppeteer-extra');
// const StealthPlugin = require('puppeteer-extra-plugin-stealth');
// puppeteer.use(StealthPlugin());

// const fs = require('fs');
// const path = require('path');
// const os = require('os');
// const { spawn, execSync } = require('child_process');
// const { OBSWebSocket } = require('obs-websocket-js'); 

// // =========================================================================================
// // 🛡️ GLOBAL CRASH PREVENTION SHIELD
// // =========================================================================================
// process.on('uncaughtException', (err) => {
//     console.error('\n========================================');
//     console.error('[💥] UNCAUGHT EXCEPTION');
//     console.error(err);
//     console.error('========================================\n');
// });

// process.on('unhandledRejection', (reason) => {
//     console.error('\n========================================');
//     console.error('[💥] UNHANDLED REJECTION');
//     console.error(reason);
//     console.error('========================================\n');
// });

// const obs = new OBSWebSocket(); 

// // =========================================================================================
// // ⏱️ BIG VARIABLE: FORCE AUTO-REFRESH TIME
// // =========================================================================================
// const FORCE_REFRESH_MINUTES = 9; 
// const FORCE_REFRESH_MS = FORCE_REFRESH_MINUTES * 60 * 1000;
// const NO_REFRESH_DOMAINS = ['youtube.com', 'facebook.com', 'streamed.pk', 'cricstreams.', 'sport4u.online', 'website-vercel-helper-d-jaja-3-2.vercel.app', 'websitestream.netlify.app'];

// // =========================================================================================
// // 🛠️ OUR CUSTOM OVERLAY ENV VARIABLES
// // =========================================================================================
// const selectedQuality = process.env.STREAM_QUALITY || 'Original (1080p Max)';
// const selectedFormat = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
// const ENABLE_BLACK_OVERLAY = process.env.ENABLE_BLACK_OVERLAY || 'OFF';
// const BLACK_OVERLAY_OPACITY = process.env.BLACK_OVERLAY_OPACITY || '100';
// const ENABLE_STREAM_AUDIO = process.env.ENABLE_STREAM_AUDIO !== 'OFF';
// const ENABLE_BACKGROUND_AUDIO = process.env.ENABLE_BACKGROUND_AUDIO === 'ON'; 
// const ENABLE_PIC_OVERLAY = process.env.ENABLE_PIC_OVERLAY === 'ON';
// const ENABLE_TEXT_OVERLAY = process.env.ENABLE_TEXT_OVERLAY === 'ON';
// const VIDEO_OVERLAY_MODE = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
// const VIDEO_OVERLAY_POSITION = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
// const VIDEO_SHOW_TIME = parseInt(process.env.VIDEO_SHOW_TIME) || 10;
// const VIDEO_HIDE_TIME = parseInt(process.env.VIDEO_HIDE_TIME) || 5;

// const WATERMARK_ICON_INPUT = process.env.WATERMARK_ICON || 'Football ⚽';
// const CENTER_POWER_TEXT = process.env.CENTER_POWER_TEXT || 'None';
// let MATCH_ICON = '⚽';
// if (WATERMARK_ICON_INPUT.includes('Cricket')) MATCH_ICON = '🏏';
// else if (WATERMARK_ICON_INPUT.includes('Both')) MATCH_ICON = '⚽ 🏏';

// const SERVER_SELECTION = process.env.SERVER_SELECTION || 'None';
// const PROXY_ENGINE = process.env.PROXY_ENGINE || 'Cloudflare WARP (Recommended)';

// const YT_KEY = process.env.YOUTUBE_KEY || '';
// const FB_KEY = process.env.FACEBOOK_KEY || '';
// const PIC_URLS_INPUT = process.env.PIC_URLS || '';

// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH UEFA NATIONS LEAGUE)
// // =========================================================================================
// // const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// // const TEAM_DB = {
// //     // --- UEFA NATIONS LEAGUE A GROUPS ---
// //     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' },
// //     3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
// //     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
// //     7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
// //     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' },
// //     11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
// //     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' },
// //     15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

// //     // --- OTHER TOP COUNTRIES ---
// //     21: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 22: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
// //     23: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 24: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
// //     25: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 26: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
// //     27: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 28: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
// //     29: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 30: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

// //     // --- CLUBS (Original Wikimedia SVGs - No Size Errors) ---
// //     51: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
// //     52: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
// //     53: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
// //     54: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
// //     55: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
// //     56: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
// //     57: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
// //     58: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
// //     59: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
// //     60: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
// //     61: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' }
// // };


// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH ALL UEFA LEAGUES A, B, C, D)
// // =========================================================================================
// const SCOREBOARD_LEAGUE = process.env.SCOREBOARD_LEAGUE || 'OFF';
// const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// const TEAM_DB = {
//     // --- UEFA LEAGUE A ---
//     // Group A1
//     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' }, 3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
//     // Group A2
//     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' }, 7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
//     // Group A3
//     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' }, 11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
//     // Group A4
//     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' }, 15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

//     // --- UEFA LEAGUE B ---
//     // Group B1
//     17: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 18: { name: 'Switzerland', flag: 'https://flagcdn.com/w40/ch.png' }, 19: { name: 'Slovenia', flag: 'https://flagcdn.com/w40/si.png' }, 20: { name: 'North Macedonia', flag: 'https://flagcdn.com/w40/mk.png' },
//     // Group B2
//     21: { name: 'Hungary', flag: 'https://flagcdn.com/w40/hu.png' }, 22: { name: 'Ukraine', flag: 'https://flagcdn.com/w40/ua.png' }, 23: { name: 'Georgia', flag: 'https://flagcdn.com/w40/ge.png' }, 24: { name: 'Northern Ireland', flag: 'https://flagcdn.com/w40/gb-nir.png' },
//     // Group B3
//     25: { name: 'Israel', flag: 'https://flagcdn.com/w40/il.png' }, 26: { name: 'Austria', flag: 'https://flagcdn.com/w40/at.png' }, 27: { name: 'Republic of Ireland', flag: 'https://flagcdn.com/w40/ie.png' }, 28: { name: 'Kosovo', flag: 'https://flagcdn.com/w40/xk.png' },
//     // Group B4
//     29: { name: 'Poland', flag: 'https://flagcdn.com/w40/pl.png' }, 30: { name: 'Bosnia and Herzegovina', flag: 'https://flagcdn.com/w40/ba.png' }, 31: { name: 'Romania', flag: 'https://flagcdn.com/w40/ro.png' }, 32: { name: 'Sweden', flag: 'https://flagcdn.com/w40/se.png' },

//     // --- UEFA LEAGUE C ---
//     // Group C1
//     33: { name: 'Albania', flag: 'https://flagcdn.com/w40/al.png' }, 34: { name: 'Finland', flag: 'https://flagcdn.com/w40/fi.png' }, 35: { name: 'Belarus', flag: 'https://flagcdn.com/w40/by.png' }, 36: { name: 'San Marino', flag: 'https://flagcdn.com/w40/sm.png' },
//     // Group C2
//     37: { name: 'Montenegro', flag: 'https://flagcdn.com/w40/me.png' }, 38: { name: 'Armenia', flag: 'https://flagcdn.com/w40/am.png' }, 39: { name: 'Cyprus', flag: 'https://flagcdn.com/w40/cy.png' }, 40: { name: 'Latvia', flag: 'https://flagcdn.com/w40/lv.png' },
//     // Group C3
//     41: { name: 'Kazakhstan', flag: 'https://flagcdn.com/w40/kz.png' }, 42: { name: 'Slovakia', flag: 'https://flagcdn.com/w40/sk.png' }, 43: { name: 'Faroe Islands', flag: 'https://flagcdn.com/w40/fo.png' }, 44: { name: 'Moldova', flag: 'https://flagcdn.com/w40/md.png' },
//     // Group C4
//     45: { name: 'Iceland', flag: 'https://flagcdn.com/w40/is.png' }, 46: { name: 'Bulgaria', flag: 'https://flagcdn.com/w40/bg.png' }, 47: { name: 'Estonia', flag: 'https://flagcdn.com/w40/ee.png' }, 48: { name: 'Luxembourg', flag: 'https://flagcdn.com/w40/lu.png' },

//     // --- UEFA LEAGUE D ---
//     // Group D1
//     49: { name: 'Malta', flag: 'https://flagcdn.com/w40/mt.png' }, 50: { name: 'Gibraltar', flag: 'https://flagcdn.com/w40/gi.png' }, 51: { name: 'Andorra', flag: 'https://flagcdn.com/w40/ad.png' },
//     // Group D2
//     52: { name: 'Lithuania', flag: 'https://flagcdn.com/w40/lt.png' }, 53: { name: 'Azerbaijan', flag: 'https://flagcdn.com/w40/az.png' }, 54: { name: 'Liechtenstein', flag: 'https://flagcdn.com/w40/li.png' },

//     // --- OTHER TOP COUNTRIES ---
//     61: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 62: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
//     63: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 64: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
//     65: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 66: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
//     67: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 68: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
//     69: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 70: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

//     // --- CLUBS ---
//     81: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
//     82: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     83: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     84: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     85: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
//     86: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     87: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     88: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
//     89: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     90: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
//     91: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' },




// // --- PREMIER LEAGUE ---
//     101: { name: 'AFC Bournemouth', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     102: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     103: { name: 'Aston Villa', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     104: { name: 'Brentford', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     105: { name: 'Brighton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     106: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     107: { name: 'Coventry City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     108: { name: 'Crystal Palace', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     109: { name: 'Everton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     110: { name: 'Fulham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     111: { name: 'Hull City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     112: { name: 'Ipswich Town', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     113: { name: 'Leeds United', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     114: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' }, 
//     115: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     116: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     117: { name: 'Newcastle', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     118: { name: 'Nott\'m Forest', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     119: { name: 'Sunderland', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     120: { name: 'Tottenham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LALIGA ---
//     121: { name: 'Athletic Club', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     122: { name: 'Atletico Madrid', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     123: { name: 'CA Osasuna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     124: { name: 'Deportivo Alaves', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     125: { name: 'Elche CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     126: { name: 'FC Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     127: { name: 'Getafe CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     128: { name: 'Levante UD', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     129: { name: 'Malaga CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     130: { name: 'Rayo Vallecano', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     131: { name: 'RC Celta', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     132: { name: 'Deportivo La Coruna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     133: { name: 'Espanyol', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     134: { name: 'Real Betis', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     135: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' },
//     136: { name: 'Racing Santander', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     137: { name: 'Real Sociedad', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     138: { name: 'Sevilla FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     139: { name: 'Valencia CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     140: { name: 'Villarreal CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- BUNDESLIGA ---
//     141: { name: 'FC Koln', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     142: { name: 'Union Berlin', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     143: { name: 'Mainz 05', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     144: { name: 'Bayer Leverkusen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     145: { name: 'Borussia Dortmund', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     146: { name: 'M\'gladbach', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     147: { name: 'Eintracht Frankfurt', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     148: { name: 'FC Augsburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     149: { name: 'FC Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' },
//     150: { name: 'Schalke 04', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     151: { name: 'Hamburger SV', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     152: { name: 'RB Leipzig', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     153: { name: 'SC Freiburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     154: { name: 'SC Paderborn', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     155: { name: 'SV Elversberg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     156: { name: 'Werder Bremen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     157: { name: 'TSG Hoffenheim', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     158: { name: 'VfB Stuttgart', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LIGUE 1 ---
//     159: { name: 'AJ Auxerre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     160: { name: 'Angers SCO', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     161: { name: 'AS Monaco', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     162: { name: 'ES Troyes', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     163: { name: 'FC Lorient', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     164: { name: 'Le Havre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     165: { name: 'Le Mans', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     166: { name: 'LOSC Lille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     167: { name: 'OGC Nice', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     168: { name: 'Marseille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     169: { name: 'Lyon', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     170: { name: 'Paris FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     171: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     172: { name: 'RC Lens', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     173: { name: 'Strasbourg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     174: { name: 'Stade Brestois', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     175: { name: 'Stade Rennais', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     176: { name: 'Toulouse FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- CRICKET (OFFICIAL COUNTRY FLAGS) ---
//     201: { name: 'Afghanistan', flag: 'https://flagcdn.com/w40/af.png' }, 202: { name: 'Australia', flag: 'https://flagcdn.com/w40/au.png' },
//     203: { name: 'Bangladesh', flag: 'https://flagcdn.com/w40/bd.png' }, 204: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' },
//     205: { name: 'India', flag: 'https://flagcdn.com/w40/in.png' }, 206: { name: 'Ireland', flag: 'https://flagcdn.com/w40/ie.png' },
//     207: { name: 'New Zealand', flag: 'https://flagcdn.com/w40/nz.png' }, 208: { name: 'Pakistan', flag: 'https://flagcdn.com/w40/pk.png' },
//     209: { name: 'South Africa', flag: 'https://flagcdn.com/w40/za.png' }, 210: { name: 'Sri Lanka', flag: 'https://flagcdn.com/w40/lk.png' },
//     211: { name: 'West Indies', flag: 'https://flagcdn.com/w40/jm.png' }, 212: { name: 'Zimbabwe', flag: 'https://flagcdn.com/w40/zw.png' },
//     213: { name: 'Canada', flag: 'https://flagcdn.com/w40/ca.png' }, 214: { name: 'Namibia', flag: 'https://flagcdn.com/w40/na.png' },
//     215: { name: 'Nepal', flag: 'https://flagcdn.com/w40/np.png' }, 216: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
//     217: { name: 'Oman', flag: 'https://flagcdn.com/w40/om.png' }, 218: { name: 'Papua New Guinea', flag: 'https://flagcdn.com/w40/pg.png' },
//     219: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 220: { name: 'UAE', flag: 'https://flagcdn.com/w40/ae.png' },
//     221: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }
// };


// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)

// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)
// // =========================================================================================
// let picSequenceData = []; // Ab sirf string nahi, objects save honge { src, duration }

// async function loadAllPictures() {
//     if (!ENABLE_PIC_OVERLAY) return;
//     picSequenceData = [];
    
//     // 1. Local Images (2 Seconds = 2000ms)
//     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
//     let seqIndex = 1;
//     while(true) {
//         let found = false;
//         for (let ext of possiblePicExts) {
//             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
//             if (fs.existsSync(tempPath)) {
//                 let extName = ext.replace('.', '');
//                 if (extName === 'jpg') extName = 'jpeg';
//                 const base64Data = fs.readFileSync(tempPath).toString('base64');
//                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
//                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
//                 found = true;
//                 break;
//             }
//         }
//         if (!found) break; 
//         seqIndex++;
//     }

//     // 2. URL Images Download (1 Second = 1000ms)
//     const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.startsWith('http'));
//     for (let i = 0; i < urls.length; i++) {
//         try {
//             console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
//             const resp = await fetch(urls[i]);
//             const arrayBuffer = await resp.arrayBuffer();
//             const base64Data = Buffer.from(arrayBuffer).toString('base64');
//             const contentType = resp.headers.get('content-type') || 'image/jpeg';
//             picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
//             console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
//         } catch(e) {
//             console.log(`[❌] Failed to download URL Pic ${i+1}: ${urls[i]}`);
//         }
//     }
// }


// // async function loadAllPictures() {
// //     if (!ENABLE_PIC_OVERLAY) return;
// //     picSequenceData = [];
    
// //     // 1. Local Images (2 Seconds = 2000ms)
// //     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
// //     let seqIndex = 1;
// //     while(true) {
// //         let found = false;
// //         for (let ext of possiblePicExts) {
// //             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
// //             if (fs.existsSync(tempPath)) {
// //                 let extName = ext.replace('.', '');
// //                 if (extName === 'jpg') extName = 'jpeg';
// //                 const base64Data = fs.readFileSync(tempPath).toString('base64');
// //                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
// //                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
// //                 found = true;
// //                 break;
// //             }
// //         }
// //         if (!found) break; 
// //         seqIndex++;
// //     }

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     // const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.length > 0);

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     const urls = PIC_URLS_INPUT.split('::').map(u => u.trim()).filter(u => u.length > 0);
    
// //     for (let i = 0; i < urls.length; i++) {
// //         try {
// //             if (urls[i].startsWith('data:image')) {
// //                 // Agar input pehle se Base64 hai, toh seedha add kar do (Download ki zaroorat nahi)
// //                 picSequenceData.push({ src: urls[i], duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded Base64 Pic ${i+1} (1s)`);
                
// //             } else if (urls[i].startsWith('http')) {
// //                 // Agar normal URL hai, toh fetch karke Base64 banalo
// //                 console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
// //                 const resp = await fetch(urls[i]);
// //                 const arrayBuffer = await resp.arrayBuffer();
// //                 const base64Data = Buffer.from(arrayBuffer).toString('base64');
// //                 const contentType = resp.headers.get('content-type') || 'image/jpeg';
                
// //                 picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
// //             }
// //         } catch(e) {
// //             console.log(`[❌] Failed to process Pic ${i+1}`);
// //         }
// //     }
// // }


// // =========================================================================================
// // 🎬 VIDEO OVERLAY PRELOAD (Base64)
// // =========================================================================================
// let videoOverlayBase64 = null;
// if (VIDEO_OVERLAY_MODE !== 'OFF') {
//     const videoOverlayPath = path.join(process.cwd(), 'video', 'video1.mp4'); 
//     if (fs.existsSync(videoOverlayPath)) {
//         const base64Data = fs.readFileSync(videoOverlayPath).toString('base64');
//         videoOverlayBase64 = `data:video/mp4;base64,${base64Data}`;
//         console.log(`[🎬] Found Video Overlay: video1.mp4 loaded into memory successfully.`);
//     } else {
//         console.log(`[🎬] Video Overlay NOT found. Skipping video overlay function.`);
//     }
// }

// let RES_W = 1920, RES_H = 1080, BITRATE = 5000;
// if (selectedQuality === '360p') { RES_W = 640; RES_H = 360; BITRATE = 800; }
// else if (selectedQuality === '480p') { RES_W = 854; RES_H = 480; BITRATE = 1500; }
// else if (selectedQuality === '720p') { RES_W = 1280; RES_H = 720; BITRATE = 3000; }
// else if (selectedQuality === '1080p') { RES_W = 1920; RES_H = 1080; BITRATE = 4500; }

// if (selectedFormat.includes('Shorts')) { let temp = RES_W; RES_W = RES_H; RES_H = temp; }
// console.log(`[🚀] Smart Engine Locked to: ${RES_W}x${RES_H} @ ${BITRATE}kbps`);

// // =========================================================================================
// // 🔄 DYNAMIC URL PARSER & PHASE SCHEDULER
// // =========================================================================================
// function parseDurationToMs(str) {
//     if (!str || str.toLowerCase() === 'none') return null;
//     let ms = 0; const hMatch = str.match(/(\d+)\s*h/i); const mMatch = str.match(/(\d+)\s*m/i);
//     if (hMatch) ms += parseInt(hMatch[1]) * 60 * 60 * 1000;
//     if (mMatch) ms += parseInt(mMatch[1]) * 60 * 1000;
//     return ms > 0 ? ms : null;
// }

// let rawUrls = (process.env.TARGET_URLS || '').trim();
// let IS_EMPTY_URL = false; // 🟢 Naya flag

// // Agar input empty hai ya kisi ne "None" likha hai
// if (rawUrls === '' || rawUrls.toLowerCase() === 'none') {
//     rawUrls = 'about:blank::None'; // Black blank page set karega
//     IS_EMPTY_URL = true; // 🟢 Flag ON kar diya
// }

// let phases = [];
// rawUrls.split('|').forEach(phaseStr => {
//     let parts = phaseStr.split('::');
//     let urlsPart = parts[0].trim();
//     let durationPart = parts.length > 1 ? parts[1].trim() : 'None';
    
//     let phaseUrls = urlsPart.split(',').map(u => {
//     let trimmed = u.trim();
//     let hangThreshold = 8000; 
//     if (trimmed.startsWith('!')) { hangThreshold = 20000; trimmed = trimmed.substring(1); }
//     // 🟢 UPDATE: Agar 'about:blank' hai toh uske aage https:// mat lagao
//     if (!trimmed.startsWith('http') && trimmed !== 'about:blank') trimmed = 'https://' + trimmed;
//     return { url: trimmed, hangTime: hangThreshold };
// }).filter(u => u.url !== 'https://');
    
//     if (phaseUrls.length > 0) {
//         phases.push({ urls: phaseUrls, durationStr: durationPart, durationMs: parseDurationToMs(durationPart) });
//     }
// });

// if (phases.length === 0) {
//     phases.push({ urls: [{ url: 'https://dadocric.st/player.php?id=starsp3&v=m', hangTime: 8000 }], durationStr: 'None', durationMs: null });
// }

// let currentPhaseIndex = 0;
// let urlList = phases[currentPhaseIndex].urls;
// let currentUrlIndex = 0;
// let phaseEndTime = null;

// console.log(`\n[📅] TOTAL SCHEDULED MATCHES/PHASES: ${phases.length}`);
// phases.forEach((p, i) => console.log(`  -> Phase ${i + 1}: ${p.urls.length} URLs | Duration: ${p.durationStr}`));

// // Single System Variables
// let browserArgs = []; 
// let browser = null; 
// let page = null;
// let obsProcess = null; let audioProcesses = [];

// async function createBrowserInstance(args) {
//     return await puppeteer.launch({
//         headless: false, 
//         defaultViewport: { width: RES_W, height: RES_H },
//         ignoreDefaultArgs: ['--enable-automation'], 
//         args: args
//     });
// }

// // =========================================================================================
// // 🛡️ OVERLAYS (Restored to Original)
// // =========================================================================================
// async function injectBlackOverlay(page) {
//     if (!page || ENABLE_BLACK_OVERLAY === 'OFF') return;
//     try {
//         await page.evaluate((overlayMode, opacityVal) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-black-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-black-overlay';
                        
//                         let rawOpacity = parseInt(opacityVal);
//                         let mainOpacity = rawOpacity > 100 ? 1 : (rawOpacity / 100);
//                         let baseCss = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; pointer-events: none !important; z-index: 2147483646 !important; opacity: ${mainOpacity} !important;`;
                        
//                         if (overlayMode.includes('Borders')) {
//                             container.style.cssText = baseCss;
//                             const topBlock = document.createElement('div'); topBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 40% !important; background-color: #000000 !important;`;
//                             const bottomBlock = document.createElement('div'); bottomBlock.style.cssText = `position: absolute !important; bottom: 0 !important; left: 0 !important; width: 100% !important; height: 30% !important; background-color: #000000 !important;`;
//                             const leftBlock = document.createElement('div'); leftBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 20% !important; height: 100% !important; background-color: #000000 !important;`;
//                             const rightBlock = document.createElement('div'); rightBlock.style.cssText = `position: absolute !important; top: 0 !important; right: 0 !important; width: 40% !important; height: 100% !important; background-color: #000000 !important;`;
//                             container.appendChild(topBlock); container.appendChild(bottomBlock); container.appendChild(leftBlock); container.appendChild(rightBlock);
//                         } else if (overlayMode.includes('Full Black')) { 
//                             container.style.cssText = baseCss + `background-color: #000000 !important;`; 
//                         } else if (overlayMode.includes('Tiny Holes')) { 
//                             let holeSize = 1;
//                             let extraDim = 0;
                            
//                             // Agar 100% se zyada ho, toh holes shrink honge aur overall shade dark hoga
//                             if (rawOpacity > 100) {
//                                 holeSize = Math.max(0.1, 1 - ((rawOpacity - 100) / 100)); // Shrinks hole physical size
//                                 extraDim = Math.min(1, (rawOpacity - 100) / 100);         // Increases background darkness
//                             }
                            
//                             // Updated Tiny Holes Pattern
//                             container.style.cssText = baseCss + `background-image: radial-gradient(circle, transparent ${holeSize}px, #000000 ${holeSize + 0.5}px) !important; background-size: 6px 6px !important; background-color: rgba(0, 0, 0, ${extraDim}) !important;`; 
                            
//                             // Aggressive Dimmer for 100+ Opacity
//                             if (rawOpacity > 100) {
//                                 const darkBlanket = document.createElement('div');
//                                 darkBlanket.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 100% !important; background-color: rgba(0, 0, 0, ${extraDim * 0.7}) !important; pointer-events: none !important; border: none !important; z-index: 1 !important;`;
//                                 container.appendChild(darkBlanket);
//                             }
//                         }
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, ENABLE_BLACK_OVERLAY, BLACK_OVERLAY_OPACITY);
//     } catch (e) {}
// }

// async function injectOfficialWatermark(page) {
//      if (!page || !ENABLE_TEXT_OVERLAY) return;
//      try {
//         await page.evaluate((icon, powerText) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-watermark')) {
//                         const overlay = document.createElement('div'); overlay.id = 'sport4u-watermark';

//                         let powerTextHTML = '';
//                         if (powerText && powerText.toLowerCase() !== 'none' && powerText.trim() !== '') {
//                             powerTextHTML = `
//                                 <div style="
//                                     display: inline-block;
//                                     font-size: 5.5vmin; 
//                                     font-weight: 900; 
//                                     text-transform: uppercase;
//                                     letter-spacing: 3px;
//                                     margin-bottom: 2vh;
//                                     padding: 1.2vh 4vw;
//                                     border-radius: 12px;
//                                     color: #ffffff; /* Solid White Text for 100% visibility */
//                                     text-shadow: 2px 2px 4px rgba(0,0,0,1), 0 0 15px rgba(255,255,255,0.6);
//                                     /* Box ka background jo color change karega */
//                                     background: linear-gradient(90deg, rgba(229, 9, 20, 0.85), rgba(255, 115, 0, 0.85), rgba(122, 0, 255, 0.85), rgba(229, 9, 20, 0.85));
//                                     background-size: 200% auto;
//                                     border: 2px solid rgba(255, 255, 255, 0.5);
//                                     box-shadow: 0 10px 25px rgba(0, 0, 0, 0.9), 0 0 25px rgba(255, 115, 0, 0.6);
//                                     animation: bgBoxShift 3s linear infinite, floatPulse 4s ease-in-out infinite;
//                                 ">
//                                     ${powerText}
//                                 </div>
//                             `;
//                         }

//                         overlay.innerHTML = `
//                             <div style="
//                                 font-size: 3.5vmin; 
//                                 margin-top: 2vh; 
//                                 color: #dddddd; 
//                                 text-shadow: 1px 1px 2px #000; 
//                                 text-align: center;
//                                 padding: 3vh;
//                                 border-radius: 15px;
//                                 background: linear-gradient(270deg, #1a0b1c, #0d1a26, #1c110a, #0a1c13, #1c0a0a);
//                                 background-size: 800% 800%;
//                                 animation: moveBg 12s ease infinite, colorShift 120s linear infinite;
//                             ">
//                                 ${powerTextHTML}

//                                 <div style="font-weight: bold; margin-bottom: 1vh;">Guys, please support me ❤️🙏</div>
//                                 <div style="font-size: 2.8vmin; color: #ffffff; font-style: italic; opacity: 0.95;">
//                                     "Before you skip this video, please check the pinned comment... Without it, my hard work feels incomplete. 😢👇"
//                                 </div>
                                
//                                 <div style="
//                                     display: flex;
//                                     justify-content: flex-end;
//                                     padding-right: 4%;
//                                     margin-top: 1.6vh;
//                                 ">
//                                     <div style="
//                                         display: inline-flex;
//                                         align-items: center;
//                                         gap: 6px;
//                                         background: linear-gradient(180deg, #0f3d29 0%, #061f14 100%);
//                                         border: 1.5px solid #d4af37;
//                                         color: #f3d478;
//                                         font-family: 'Georgia', serif;
//                                         font-weight: 700;
//                                         font-size: 2vmin;
//                                         letter-spacing: 1px;
//                                         padding: 0.5vh 2.2vw;
//                                         border-radius: 50px;
//                                         box-shadow: 0 4px 14px rgba(0, 0, 0, 0.7), 0 0 12px rgba(46, 204, 113, 0.25);
//                                     ">
//                                         TRUSTED & VERIFIED <span style="color: #4ade80; font-family: sans-serif; font-weight: 900;">✔</span>
//                                     </div>
//                                 </div>
//                             </div>

//                             <style>
//                                 @keyframes moveBg { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
//                                 @keyframes colorShift { 0% { filter: hue-rotate(0deg); } 100% { filter: hue-rotate(3600deg); } }
                                
//                                 /* Box Background Animation */
//                                 @keyframes bgBoxShift { to { background-position: 200% center; } }
                                
//                                 /* Floating and Pulsing Animation */
//                                 @keyframes floatPulse { 
//                                     0%, 100% { transform: translateY(0px) scale(1); box-shadow: 0 10px 25px rgba(0,0,0,0.9), 0 0 25px rgba(255, 115, 0, 0.6); } 
//                                     50% { transform: translateY(-8px) scale(1.03); box-shadow: 0 15px 35px rgba(0,0,0,1), 0 0 40px rgba(122, 0, 255, 0.8); } 
//                                 }
//                             </style>
//                         `;
                        
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important; background-color: rgba(0, 0, 0, 0.70) !important; color: #ffffff !important; padding: 1vh 2vw !important; font-family: 'Segoe UI', Arial, sans-serif !important; font-size: 4vmin !important; font-weight: bold !important; text-align: center !important; border-top: 0.3vmin solid #e50914 !important; border-bottom: 0.3vmin solid #e50914 !important; width: 100vw !important; height: auto !important; max-height: none !important; overflow: visible !important; box-sizing: border-box !important; display: flex !important; flex-direction: column !important; justify-content: flex-start !important; align-items: center !important; pointer-events: none !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, MATCH_ICON, CENTER_POWER_TEXT); 
//     } catch (e) {}
// }

// async function injectRandomPicOverlay(page) {
//     if (!page || !ENABLE_PIC_OVERLAY || picSequenceData.length === 0) return;
//     try {
//         await page.evaluate((picArray) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-random-pic')) {
//                         const overlay = document.createElement('img'); overlay.id = 'sport4u-random-pic';
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; object-fit: contain !important; z-index: 2147483647 !important; pointer-events: none !important; display: none !important; background-color: transparent !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
                        
//                         function triggerRandomShow() {
//                             if (!document.getElementById('sport4u-random-pic')) return; 
//                             const nextShowDelay = Math.floor(Math.random() * (15000 - 5000 + 1)) + 5000;
//                             setTimeout(() => {
//                                 const img = document.getElementById('sport4u-random-pic');
//                                 if (img) {
//                                     img.style.setProperty('display', 'block', 'important');
//                                     let currentSeqIndex = 0; 
//                                     img.src = picArray[currentSeqIndex].src; 
                                    
//                                     function showNext() {
//                                         currentSeqIndex++;
//                                         if(currentSeqIndex >= picArray.length) { 
//                                             img.style.setProperty('display', 'none', 'important'); 
//                                             triggerRandomShow(); 
//                                         } else { 
//                                             img.src = picArray[currentSeqIndex].src; 
//                                             setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                         }
//                                     }
//                                     setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                 }
//                             }, nextShowDelay);
//                         }
//                         triggerRandomShow();
//                     }
//                 } catch(e) {}
//             }, 2000); 
//         }, picSequenceData);
//     } catch (e) {}
// }

// async function injectVideoOverlay(page) {
//     if (!page || !videoOverlayBase64 || VIDEO_OVERLAY_MODE === 'OFF') return;
//     try {
//         await page.evaluate((base64Video, mode, position, showSecs, hideSecs) => {
//             let videoState = 'waiting'; 
//             let secondsCounter = 0;
//             setInterval(() => {
//                 try {
//                     let vid = document.getElementById('sport4u-video-overlay');
//                     if (!vid) {
//                         vid = document.createElement('video');
//                         vid.id = 'sport4u-video-overlay'; vid.src = base64Video; vid.muted = true; vid.playsInline = true; vid.loop = true;
                        
//                         // Smart Positioning System
//                         let posCss = '';
//                         if (position === 'Top Left') posCss = 'top: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Top Right') posCss = 'top: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Top Center') posCss = 'top: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
//                         else if (position === 'Middle Center') posCss = 'top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;';
//                         else if (position === 'Bottom Left') posCss = 'bottom: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Bottom Right') posCss = 'bottom: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Bottom Center') posCss = 'bottom: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
                        
//                         vid.style.cssText = `position: fixed !important; width: 25vw !important; z-index: 2147483648 !important; pointer-events: none !important; background-color: transparent !important; transition: opacity 1s ease-in-out !important; border-radius: 12px !important; box-shadow: 0px 10px 30px rgba(0,0,0,0.8) !important; opacity: 0 !important; ${posCss}`;
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(vid);
                        
//                         if (mode.includes('Always ON')) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.play().catch(()=>{}); 
//                         }
//                         videoState = 'waiting'; secondsCounter = 0;
//                     }
//                     if (mode.includes('Always ON')) { if (vid.paused) vid.play().catch(()=>{}); return; }
                    
//                     if (videoState === 'waiting') {
//                         secondsCounter++;
//                         if (secondsCounter >= hideSecs) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.currentTime = 0; 
//                             vid.play().catch(()=>{}); 
//                             videoState = 'playing'; 
//                             secondsCounter = 0; 
//                         }
//                     } else if (videoState === 'playing') {
//                         secondsCounter++;
//                         if (secondsCounter >= showSecs) { 
//                             vid.style.setProperty('opacity', '0', 'important'); 
//                             vid.pause(); 
//                             videoState = 'waiting'; 
//                             secondsCounter = 0; 
//                         }
//                     }
//                 } catch(e) {}
//             }, 1000); 
// }, videoOverlayBase64, VIDEO_OVERLAY_MODE, VIDEO_OVERLAY_POSITION, VIDEO_SHOW_TIME, VIDEO_HIDE_TIME);
//     } catch (e) {}
// }

// async function injectScoreboardOverlay(page) {
//     if (!page || SCOREBOARD_MATCHES === 'OFF' || SCOREBOARD_MATCHES.trim() === '') return;
//     try {
//         await page.evaluate((matchesStr, teamDB) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-scoreboard-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-scoreboard-overlay';
                        
//                         // Bottom 30% Fixed Container
//                         container.style.cssText = `position: fixed !important; bottom: 0 !important; left: 0 !important; width: 100vw !important; height: 35vh !important; pointer-events: none !important; z-index: 2147483648 !important; background: rgba(0, 0, 0, 0.75) !important; padding: 1.5vh 2vw !important; box-sizing: border-box !important; border-top: 2px solid #e50914 !important; display: flex !important; flex-direction: column !important; flex-wrap: wrap !important; align-content: flex-start !important; gap: 0.5vh 3vw !important;`;

//                         // Pura text pehle '|' se todain taake Leagues alag ho jayein
//                         let leagueGroups = matchesStr.split('|').map(g => g.trim()).filter(g => g.length > 0);

//                         leagueGroups.forEach((group) => {
//                             // Har group ko '=' se todain taake League Name aur Matches alag hon
//                             let parts = group.split('=');
//                             let leagueName = parts.length > 1 ? parts[0].trim() : '';
//                             let matchData = parts.length > 1 ? parts[1].trim() : parts[0].trim();

//                             // 🏆 Agar League ka naam hai, toh pehle uska title render karein
//                             if (leagueName) {
//                                 const headerRow = document.createElement('div');
//                                 headerRow.style.cssText = `width: max-content; color: #ffcc00; font-size: 3vmin; font-weight: 900; font-family: 'Segoe UI', Arial, sans-serif; text-transform: uppercase; letter-spacing: 1px; margin-top: 1vh; margin-bottom: 0.5vh; text-shadow: 1px 1px 2px rgba(0,0,0,0.8); border-bottom: 1px solid rgba(255, 204, 0, 0.5); padding-bottom: 0.2vh;`;
//                                 headerRow.innerText = leagueName;
//                                 container.appendChild(headerRow);
//                             }

//                             // Ab Matches ko '&' se todain aur render karein
//                             let matches = matchData.split('&').map(m => m.trim()).filter(m => m.length > 0);
                            
//                             matches.forEach((matchStr) => {
//                                 let teamParts = matchStr.split(',').map(p => p.trim());
//                                 let t1Id = teamParts[0]; 
//                                 let t2Id = teamParts[1];

//                                 let defaultImg = 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg';
                                
//                                 // 🟢 NAYA FIX: ID aur Name dono se search karne ki logic
//                                 const getTeam = (query) => {
//                                     if (teamDB[query]) return teamDB[query]; // Agar number (ID) hai toh direct match
//                                     let lowerQuery = query.toLowerCase();
//                                     for (let key in teamDB) {
//                                         if (teamDB[key].name.toLowerCase() === lowerQuery) {
//                                             return teamDB[key]; // Agar naam likha hai toh db se match
//                                         }
//                                     }
//                                     return { name: query, flag: defaultImg }; // Agar DB mein nahi hai toh wahi naam dikhao (bina 'Team' word ke)
//                                 };

//                                 let t1 = getTeam(t1Id);
//                                 let t2 = getTeam(t2Id);

//                                 const row = document.createElement('div');
//                                 row.style.cssText = `display: flex; justify-content: space-between; align-items: center; background: rgba(230, 235, 230, 0.95); border-radius: 4px; padding: 0.5vh 1.5vw; box-shadow: 0 2px 4px rgba(0,0,0,0.5); width: max-content; min-width: 32vw; max-height: 4vh; overflow: hidden; margin-bottom: 0.5vh;`;

//                                 row.innerHTML = `
//                                     <div style="display: flex; align-items: center; justify-content: flex-end; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         ${t1.name} 
//                                         <img src="${t1.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-left: 1vw;">
//                                     </div>
//                                     <div style="padding: 0 1.5vw; font-size: 3vmin; font-weight: 900; color: #333; font-family: 'Courier New', monospace;">
//                                         -
//                                     </div>
//                                     <div style="display: flex; align-items: center; justify-content: flex-start; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         <img src="${t2.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-right: 1vw;"> 
//                                         ${t2.name}
//                                     </div>
//                                 `;
//                                 container.appendChild(row);
//                             });
//                         });

//                         let target = document.body || document.documentElement;
//                         if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 2000);
//         }, SCOREBOARD_MATCHES, TEAM_DB);
//     } catch(e) {}
// }

// async function applyAllOverlays(page) {
//     if(!page) return;
//     await injectBlackOverlay(page);
//     await injectOfficialWatermark(page);
//     await injectRandomPicOverlay(page);
//     await injectVideoOverlay(page);
//     await injectScoreboardOverlay(page); // SCOREBOARD ACTIVATED
// }

// // =========================================================================================
// // 🛡️ NETWORK BLOCKER & FIREWALL
// // =========================================================================================
// async function setupNetworkAdBlocker(p) {
//     if (!p) return;
//     try {
//         await p.setRequestInterception(true);
//         p.on('request', (request) => {
//             const url = request.url().toLowerCase();
//             const type = request.resourceType();

//             if (request.isNavigationRequest() && request.frame() === p.mainFrame()) {
//                 const targetUrl = request.url().toLowerCase();
//                 const adKeywords = ['popads', 'exoclick', 'adsterra', 'onclickads', 'jerkmate', 'adrevenue', 'fanduel', 'bet', 'casino'];
//                 if (adKeywords.some(keyword => targetUrl.includes(keyword))) {
//                     request.abort().catch(()=>{});
//                     return;
//                 }
//             }

//             if (url.includes('popads') || url.includes('exoclick') || url.includes('adsterra') || url.includes('onclickads') || url.includes('jerkmate') || url.includes('adrevenue') || url.includes('fanduel') || url.includes('doubleclick') || (type === 'script' && (url.includes('analytics') || url.includes('tracking') || url.includes('ad-delivery') || url.includes('pop') || url.includes('zone')))) {
//                 request.abort().catch(()=>{});
//             } else {
//                 request.continue().catch(()=>{});
//             }
//         });
//     } catch (e) {}
// }

// async function applyPreloadFirewall(p) {
//     if (!p) return;
//     try {
//         await p.evaluateOnNewDocument(() => {
//             const originalAttachShadow = Element.prototype.attachShadow;
//             Element.prototype.attachShadow = function(init) {
//                 if (init && init.mode === 'closed') init.mode = 'open'; 
//                 const shadowRoot = originalAttachShadow.call(this, init);
//                 const observer = new MutationObserver(() => {
//                     const adElements = shadowRoot.querySelectorAll('in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"], [src*="adexchangerapid"]');
//                     if (adElements.length > 0) { this.remove(); }
//                 });
//                 observer.observe(shadowRoot, { childList: true, subtree: true });
//                 return shadowRoot;
//             };
//             Element.prototype.attachShadow.toString = function() { return "function attachShadow() { [native code] }"; };
//             window.alert = function() {}; window.confirm = function() { return true; }; window.prompt = function() { return null; }; window.open = function() { return null; };
//             Object.defineProperty(window, 'onbeforeunload', { configurable: true, get: function() { return null; }, set: function() { return null; } });
//             document.addEventListener('click', (e) => {
//                 const target = e.target;
//                 if (target && (target.tagName === 'A' || target.closest('a'))) {
//                     const link = target.tagName === 'A' ? target : target.closest('a');
//                     if (link.href && !link.href.includes(window.location.hostname) && !link.href.includes('javascript')) {
//                         e.preventDefault(); e.stopPropagation(); return false;
//                     }
//                 }
//             }, true);

//             const style = document.createElement('style');
//             // FIX 1: Pichli baar wali opacity: 0 hata di taake video fullscreen ho sake
//             style.textContent = `html, body { background-color: #000000 !important; overflow: hidden !important; } in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"] { display: none !important; opacity: 0 !important; pointer-events: none !important; }`;
//             document.documentElement.appendChild(style);

//             // FIX 2: Naya URL khulte hi puri website ke upar Instant Black Shield laga di
//             if (window.self === window.top) {
//                 const observer = new MutationObserver(() => {
//                     if (document.body && !document.getElementById('instant-black-shield')) {
//                         const shield = document.createElement('div');
//                         shield.id = 'instant-black-shield';
//                         shield.style.cssText = 'position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; background-color: #000000 !important; z-index: 2147483646 !important;';
//                         document.documentElement.appendChild(shield);
//                         observer.disconnect();
//                     }
//                 });
//                 observer.observe(document.documentElement, { childList: true, subtree: true });
//             }
//         });
//     } catch (e) {}
// }

// // =========================================================================================
// // 🛡️ UI OVERLAYS
// // =========================================================================================
// async function showLoadingUI(page, title, sub) {
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return; // 🛑 Empty URL par Reconnecting/Loading spinners block kar do
//     try {
//         await page.evaluate((t, s) => {
//             if (window.self !== window.top) return;
//             let overlay = document.getElementById('smart-stream-overlay');
//             if (overlay) {
//                 const titleEl = overlay.querySelector('.stream-title');
//                 const subEl = overlay.querySelector('.stream-sub');
//                 if (titleEl) titleEl.innerHTML = t;
//                 if (subEl) subEl.innerHTML = s;
//                 overlay.style.setProperty('display', 'flex', 'important');
//                 overlay.style.setProperty('opacity', '1', 'important');
//                 overlay.style.setProperty('z-index', '2147483647', 'important');
//             } else {
//                 overlay = document.createElement('div');
//                 overlay.id = 'smart-stream-overlay';
//                 overlay.innerHTML = `
//                     <style>
//                         #smart-stream-overlay { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; background: #000000 !important; z-index: 2147483647 !important; display: flex !important; flex-direction: column !important; justify-content: center !important; align-items: center !important; color: #ffffff !important; font-family: -apple-system, BlinkMacSystemFont, sans-serif !important; pointer-events: all !important; }
//                         .stream-spinner { width: 80px; height: 80px; border: 6px solid rgba(255, 255, 255, 0.1); border-top: 6px solid #e50914; border-radius: 50%; animation: spin-overlay 1s linear infinite; margin-bottom: 25px; box-shadow: 0 0 25px rgba(229, 9, 20, 0.4); }
//                         .progress-container { width: 300px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 10px; margin-bottom: 30px; overflow: hidden; position: relative; }
//                         .progress-bar-fill { width: 100%; height: 100%; background: linear-gradient(90deg, #e50914, #ff4d4d); position: absolute; left: -100%; animation: shift-progress 2s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
//                         @keyframes spin-overlay { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
//                         @keyframes shift-progress { 0% { left: -100%; } 50% { left: 0; } 100% { left: 100%; } }
//                         .stream-title { font-size: 36px !important; font-weight: 800 !important; letter-spacing: 3px !important; margin-bottom: 15px !important; text-transform: uppercase !important; text-shadow: 0px 4px 10px rgba(0,0,0,0.8) !important; }
//                         .stream-sub { font-size: 20px !important; color: #cccccc !important; text-align: center !important; line-height: 1.6 !important; }
//                     </style>
//                     <div class="stream-spinner"></div>
//                     <div class="progress-container"><div class="progress-bar-fill"></div></div>
//                     <div class="stream-title">${t}</div>
//                     <div class="stream-sub">${s}</div>
//                 `;
//                 document.documentElement.appendChild(overlay);
//             }
//         }, title, sub);
//     } catch (e) {}
// }

// async function hideLoadingUI(page) {
//     try {
//         await page.evaluate(() => {
//             // FIX 3: Jab video ready ho jaye, toh Spinner aur Black Shield dono ko aik sath hata do
//             const overlays = document.querySelectorAll('#smart-stream-overlay, #instant-black-shield');
//             overlays.forEach(overlay => overlay.remove());
//         });
//     } catch (e) {}
// }

// function setupOBSConfig() {
//     const obsDir = path.join(os.homedir(), '.config', 'obs-studio');
//     const profilesDir = path.join(obsDir, 'basic', 'profiles', 'Untitled');
//     const scenesDir = path.join(obsDir, 'basic', 'scenes');

//     fs.mkdirSync(profilesDir, { recursive: true }); fs.mkdirSync(scenesDir, { recursive: true });

//     fs.writeFileSync(path.join(obsDir, 'global.ini'), `[General]\nLicenseAccepted=true\n[BasicWindow]\nShowAutoConfig=false\nWarned=true\n[OBSWebSocket]\nServerEnabled=true\nServerPort=4455\nServerPassword=secret\n`);
    
//     fs.writeFileSync(path.join(profilesDir, 'basic.ini'), `[General]
// Name=Untitled
// [Video]
// BaseCX=${RES_W}
// BaseCY=${RES_H}
// OutputCX=${RES_W}
// OutputCY=${RES_H}
// FPSCommon=30
// [Output]
// Mode=Advanced
// [AdvOut]
// TrackIndex=1
// RecType=Standard
// Encoder=obs_x264
// [obs_x264]
// bitrate=${BITRATE}
// keyint_sec=2
// preset=ultrafast
// profile=main
// tune=zerolatency
// `);

//     let rtmpServer = ""; let streamKey = "";
//     if (YT_KEY && YT_KEY.trim() !== '') {
//         rtmpServer = "rtmp://a.rtmp.youtube.com/live2/"; streamKey = YT_KEY.trim();
//         console.log(`[🚀] TARGET PLATFORM: YOUTUBE`);
//     } else if (FB_KEY && FB_KEY.trim() !== '') {
//         rtmpServer = "rtmps://live-api-s.facebook.com:443/rtmp/"; streamKey = FB_KEY.trim(); 
//         console.log(`[🚀] TARGET PLATFORM: FACEBOOK`);
//     } else {
//         console.log(`[❌] ERROR: Kam az kam ek Stream Key (YouTube ya Facebook) daalna zaroori hai!`);
//         process.exit(1);
//     }

//     const serviceJson = { "settings": { "server": rtmpServer, "key": streamKey }, "type": "rtmp_custom" };
//     fs.writeFileSync(path.join(profilesDir, 'service.json'), JSON.stringify(serviceJson, null, 2));

//     const sceneJson = {
//         "current_scene": "WaitingScene", "current_program_scene": "WaitingScene", "name": "Untitled",
//         "scene_order": [{"name": "WaitingScene"}, {"name": "MainScene"}],
//         "sources": [
//             { "id": "xshm_input", "name": "Screen", "settings": { "show_cursor": false } },
//             { "id": "pulse_output_capture", "name": "Audio", "settings": {} },
//             { "id": "scene", "name": "MainScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true}, {"name": "Audio", "id": 2, "visible": true} ] } },
//             { "id": "scene", "name": "WaitingScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true} ] } }
//         ]
//     };
//     fs.writeFileSync(path.join(scenesDir, 'Untitled.json'), JSON.stringify(sceneJson, null, 2));
// }

// async function forcePlayerFullscreen(p) {
//     if (!p) return;
//     try {
//         await p.evaluate(() => {
//             document.documentElement.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('overflow', 'hidden', 'important');
//             document.documentElement.style.setProperty('overflow', 'hidden', 'important');

//             let iframes = Array.from(document.querySelectorAll('iframe'));
//             let mainIframe = null; let maxScore = -1;
//             iframes.forEach(ifr => {
//                 let w = ifr.clientWidth; let h = ifr.clientHeight; let area = w * h;
//                 if (area < 5000) return; let score = area;
//                 if (ifr.hasAttribute('allowfullscreen') || ifr.hasAttribute('webkitallowfullscreen')) score += 10000000;
//                 if (h > w) score = -1;
//                 if (score > maxScore) { maxScore = score; mainIframe = ifr; }
//             });

//             if (mainIframe) {
//                 iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                 mainIframe.style.setProperty('position', 'fixed', 'important');
//                 mainIframe.style.setProperty('top', '0px', 'important');
//                 mainIframe.style.setProperty('left', '0px', 'important');
//                 mainIframe.style.setProperty('width', '100vw', 'important');
//                 mainIframe.style.setProperty('height', '100vh', 'important');
//                 mainIframe.style.setProperty('z-index', '2147483645', 'important'); 
//                 mainIframe.style.setProperty('background-color', 'black', 'important');
//                 mainIframe.style.setProperty('border', 'none', 'important');
//                 mainIframe.style.setProperty('opacity', '1', 'important');
//                 mainIframe.style.setProperty('display', 'block', 'important');
//                 mainIframe.style.setProperty('visibility', 'visible', 'important');
//             }

//             const junkClasses = '.chat, #chat, header, footer, .sidebar, .banner, .ads, [class*="overlay"]:not(#smart-stream-overlay):not(#stream-recovery-overlay):not(#sport4u-watermark):not(#sport4u-black-overlay):not(#sport4u-random-pic):not(#sport4u-video-overlay)';
//             document.querySelectorAll(junkClasses).forEach(el => { try { el.remove(); } catch(e){ el.style.setProperty('display', 'none', 'important'); } });
//         });
//     } catch(e) {}
// }

// async function waitForActiveVisualReady(p) {
//     // 🟢 Agar black screen hai toh video dhundhne ka 20s wait bypass kar do
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return true; 
    
//     if (!p) return false;
//     let readyCount = 0;
//     for (let i = 0; i < 40; i++) { // Max 20 seconds
//         try {
//             const framePromises = p.frames().map(async (frame) => {
//                 if (frame.isDetached()) return false;
//                 try {
//                     return await frame.evaluate(() => {
//                         const v = document.querySelector('video:not(#sport4u-video-overlay)');
//                         return (v && !v.paused && v.currentTime > 0);
//                     });
//                 } catch(err) { return false; }
//             });
            
//             const results = await Promise.all(framePromises);
//             const isReady = results.some(r => r === true);
            
//             if (isReady) readyCount++; else readyCount = 0;
//             if (readyCount >= 3) return true; // 3 baar tasalli karega
//         } catch(e) {}
//         await new Promise(r => setTimeout(r, 500));
//     }
//     return false;
// }

// async function triggerSmartUnmute(p) {
//     for (const frame of p.frames()) {
//         try {
//             if (frame.isDetached()) continue;
//             await frame.evaluate(() => {
//                 const potentialElements = Array.from(document.querySelectorAll('button, div, span, a, i'));
//                 potentialElements.forEach(el => {
//                     const text = (el.innerText || el.textContent || '').trim().toUpperCase();
//                     const onClickStr = (el.getAttribute('onclick') || '').toLowerCase();
//                     const matchesText = text.includes('UNMUTE') || text.includes('MUTE ME') || text.includes('STREAM UNMUTE') || text.includes('AUDIO');
//                     const matchesJS = onClickStr.includes('unmute') || onClickStr.includes('volume') || onClickStr.includes('audio');
//                     if (matchesText || matchesJS) {
//                         const rect = el.getBoundingClientRect();
//                         const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';
//                         if (isVisible) { try { el.click(); } catch(e) {} try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } catch(e) {} }
//                     }
//                 });
//                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(media => { if (media.muted) { media.muted = false; media.volume = 1.0; } });
//             }).catch(() => {});
//         } catch (e) {}
//     }
// }

// async function initializeVideo(p, startMuted) {
//     if (!p) return;
    
//     // 🔴 FIX 1: Agar YAML mein audio OFF hai, toh stream ko permanently mute kar do
//     if (!ENABLE_STREAM_AUDIO) startMuted = true;
    
//     try {
//         if (SERVER_SELECTION !== 'None') {
//             console.log(`[*] Clicking specific Server: ${SERVER_SELECTION}`);
//             let serverClicked = false; let serverAttempts = 0;
//             while (!serverClicked && serverAttempts < 10) { 
//                 serverAttempts++;
//                 try {
//                     const clickSuccess = await p.evaluate((serverName) => {
//                         const buttons = Array.from(document.querySelectorAll('button'));
//                         const targetBtn = buttons.find(b => b.innerText && b.innerText.trim().includes(serverName));
//                         if (targetBtn) { targetBtn.click(); return true; }
//                         return false;
//                     }, SERVER_SELECTION);
//                     if (clickSuccess) { serverClicked = true; await new Promise(r => setTimeout(r, 2000)); await p.bringToFront(); } 
//                     else await new Promise(r => setTimeout(r, 2000));
//                 } catch (err) { await new Promise(r => setTimeout(r, 2000)); }
//             }
//         }

//         console.log('[*] Checking if Video is Autoplaying or Needs a Play Button...');
//         let isVideoPlaying = false; let attempts = 0;

//         while (!isVideoPlaying && attempts < 15) {
//             for (const frame of p.frames()) {
//                 try {
//                     if (frame.isDetached()) continue;
//                     const autoPlayed = await frame.evaluate(() => {
//                         let playing = false;
//                         document.querySelectorAll('video:not(#sport4u-video-overlay)').forEach(v => { 
//                             if (v.clientWidth > 50) { 
//                                 // 🟢 KING1 FIX: Force Unmute & Play aggressive check
//                                 if (v.paused) {
//                                     v.muted = false;
//                                     v.volume = 1.0;
//                                     v.play().catch(()=>{}); 
//                                 }
//                                 if (!v.paused && v.currentTime > 0) {
//                                     v.muted = false; 
//                                     v.volume = 1.0; 
//                                     playing = true; 
//                                 }
//                             } 
//                         });
//                         return playing;
//                     });
//                     if (autoPlayed) { isVideoPlaying = true; break; }

//                     const playBtn = await frame.$('.jw-icon-display[aria-label="Play"], button[data-plyr="play"], .vjs-big-play-button, [class*="unmute"], .fp-play, .play-wrapper, #play-btn'); // Added generic classes
//                     if (playBtn) {
//                         const isVisible = await frame.evaluate(el => { const style = window.getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'; }, playBtn);
//                         if (isVisible) { await frame.evaluate(el => el.click(), playBtn); await new Promise(r => setTimeout(r, 3000)); isVideoPlaying = true; break; }
//                     }
//                 } catch (err) {}
//             }
//             if (!isVideoPlaying) await new Promise(r => setTimeout(r, 2000));
//             attempts++;
//         }

//         console.log('[*] Scanning for Exact Real Video Player...');
//         let targetFrame = null;
//         for (const frame of p.frames()) {
//             try { const isRealLiveStream = await frame.evaluate(() => { const vid = document.querySelector('video:not(#sport4u-video-overlay)'); return vid && vid.clientWidth > 50 && vid.clientHeight > 50; }); if (isRealLiveStream) { targetFrame = frame; break; } } catch (e) { }
//         }

//         await forcePlayerFullscreen(p);

//         await p.evaluate(() => {
//             setInterval(() => {
//                 try {
//                     let iframes = Array.from(document.querySelectorAll('iframe'));
//                     let mainIframe = iframes.find(ifr => ifr.style.width === '100vw' && ifr.style.height === '100vh');
//                     if (mainIframe) {
//                         iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                     }
//                 } catch (err) {}
//             }, 500); 
//         }).catch(() => {});


//        if(targetFrame) {
//             await targetFrame.evaluate((muteVideo) => {
//                 window.isStreamMuted = muteVideo; 

//                 // 🎙️ ZERO-BUZZ DEEP VOICE CHANGER (Smooth Windowed Pitch + Deep Formant Shift)
//                 function applyDeepVoiceChanger(mediaEl) {
//                     if (mediaEl.dataset.voiceChanged === 'true') return;
//                     try {
//                         const AudioCtx = window.AudioContext || window.webkitAudioContext;
//                         if (!AudioCtx) return;
//                         if (!window._customAudioCtx) window._customAudioCtx = new AudioCtx();
//                         const ctx = window._customAudioCtx;
//                         if (ctx.state === 'suspended') ctx.resume();

//                         const source = ctx.createMediaElementSource(mediaEl);

//                         // 1. Sub-Rumbler Highpass (55Hz se niche ki fizool gungunahat/buzz hatane ke liye)
//                         const subClean = ctx.createBiquadFilter();
//                         subClean.type = 'highpass';
//                         subClean.frequency.value = 60;

//                         // 2. Smooth Windowed Pitch Shifter (Zero Click/Buzz using Raised-Cosine Crossfade)
//                         const sampleRate = ctx.sampleRate;
//                         const grainSize = 2048; // ~42ms zero-lag window
//                         const pitchRatio = 0.78; // 22% Deeper/Moti Aawaz (1.0 = normal, 0.78 = deep heavy voice)

//                         const pitchNode = ctx.createScriptProcessor(grainSize, 1, 1);
//                         const bufferLen = grainSize * 4;
//                         const delayBuffer = new Float32Array(bufferLen);
//                         let writeIndex = 0;
//                         let phase1 = 0;
//                         let phase2 = 0.5;
//                         const phaseStep = (1.0 - pitchRatio) / grainSize;

//                         pitchNode.onaudioprocess = function(e) {
//                             const input = e.inputBuffer.getChannelData(0);
//                             const output = e.outputBuffer.getChannelData(0);

//                             for (let i = 0; i < input.length; i++) {
//                                 delayBuffer[writeIndex] = input[i];

//                                 // Dual rotating read pointers
//                                 phase1 += phaseStep;
//                                 if (phase1 >= 1.0) phase1 -= 1.0;
//                                 if (phase1 < 0.0) phase1 += 1.0;

//                                 phase2 = phase1 + 0.5;
//                                 if (phase2 >= 1.0) phase2 -= 1.0;

//                                 const delay1 = phase1 * grainSize;
//                                 const delay2 = phase2 * grainSize;

//                                 // Linear interpolation for smooth audio reading (no metallic buzz)
//                                 let readPos1 = writeIndex - delay1;
//                                 if (readPos1 < 0) readPos1 += bufferLen;
//                                 const idx1 = Math.floor(readPos1);
//                                 const frac1 = readPos1 - idx1;
//                                 const sample1 = delayBuffer[idx1] * (1 - frac1) + delayBuffer[(idx1 + 1) % bufferLen] * frac1;

//                                 let readPos2 = writeIndex - delay2;
//                                 if (readPos2 < 0) readPos2 += bufferLen;
//                                 const idx2 = Math.floor(readPos2);
//                                 const frac2 = readPos2 - idx2;
//                                 const sample2 = delayBuffer[idx2] * (1 - frac2) + delayBuffer[(idx2 + 1) % bufferLen] * frac2;

//                                 // Smooth Hann Window Crossfade (Jump par aawaz 0 hoti hai, isliye 0% Buzz!)
//                                 const win1 = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phase1));
//                                 const win2 = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * phase2));

//                                 output[i] = (sample1 * win1) + (sample2 * win2);
//                                 writeIndex = (writeIndex + 1) % bufferLen;
//                             }
//                         };

//                         // 3. Chest Resonance Boost (Aawaz mein mardana bhaari-pan laane ke liye)
//                         const chestBoost = ctx.createBiquadFilter();
//                         chestBoost.type = 'peaking';
//                         chestBoost.frequency.value = 165;
//                         chestBoost.Q.value = 1.2;
//                         chestBoost.gain.value = 5; // Clean +5dB chest warmth

//                         // 4. Vocal Formant Shift (Original commentator ki pehchan/timbre badalne ke liye)
//                         const formantCut = ctx.createBiquadFilter();
//                         formantCut.type = 'peaking';
//                         formantCut.frequency.value = 2400;
//                         formantCut.Q.value = 1.5;
//                         formantCut.gain.value = -6;

//                         // 5. Smooth High-Cut (Sharp robotic edges hatane ke liye)
//                         const highCut = ctx.createBiquadFilter();
//                         highCut.type = 'lowpass';
//                         highCut.frequency.value = 3800;

//                         // 6. Broadcast Limiter/Compressor (Aawaz phatne ya clip hone se bachane ke liye)
//                         const compressor = ctx.createDynamicsCompressor();
//                         compressor.threshold.value = -16;
//                         compressor.knee.value = 20;
//                         compressor.ratio.value = 6;
//                         compressor.attack.value = 0.003;
//                         compressor.release.value = 0.150;

//                         // Connect Full Pipeline -> Output
//                         source.connect(subClean);
//                         subClean.connect(pitchNode);
//                         pitchNode.connect(chestBoost);
//                         chestBoost.connect(formantCut);
//                         formantCut.connect(highCut);
//                         highCut.connect(compressor);
//                         compressor.connect(ctx.destination);

//                         // Memory Garbage Collection se bachane ke liye global reference save karein
//                         window._activePitchNode = pitchNode;

//                         mediaEl.dataset.voiceChanged = 'true';
//                         console.log('[🎙️] Crystal-Clear Deep Voice Changer Activated (0% Buzz, 100% Sync)');
//                     } catch (err) {}
//                 }

//                 setInterval(() => {
//                     try {
//                         const style = document.createElement('style');
//                         style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//                         document.head.appendChild(style);

//                         const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         let realVideo = null;

//                         mediaElements.forEach(media => { 
//                             media.muted = window.isStreamMuted; 
//                             media.volume = window.isStreamMuted ? 0.0 : 1.0; 
//                             if (!window.isStreamMuted) {
//                                 applyDeepVoiceChanger(media);
//                                 if (window._customAudioCtx && window._customAudioCtx.state === 'suspended') {
//                                     window._customAudioCtx.resume().catch(()=>{});
//                                 }
//                             }
//                         });
//                         if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//                         for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//                         if (!realVideo && videos.length > 0) realVideo = videos[0];

//                         if (realVideo) { 
//                             let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//                             playerWrap.style.setProperty('position', 'fixed', 'important');
//                             playerWrap.style.setProperty('top', '0px', 'important');
//                             playerWrap.style.setProperty('left', '0px', 'important');
//                             playerWrap.style.setProperty('width', '100vw', 'important');
//                             playerWrap.style.setProperty('height', '100vh', 'important');
//                             playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//                             playerWrap.style.setProperty('background-color', 'black', 'important');
//                             playerWrap.style.setProperty('opacity', '1', 'important');
//                             playerWrap.style.setProperty('visibility', 'visible', 'important');
//                             playerWrap.style.setProperty('display', 'block', 'important');
//                             if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//                             realVideo.style.setProperty('object-fit', 'contain', 'important');
//                         }
//                     } catch(err) {}
//                 }, 500); 
//             }, startMuted).catch(() => {});
//         }

        
//         // =================== 1 : work but very hard pitch ==============
        
//         // if(targetFrame) {
//         //     await targetFrame.evaluate((muteVideo) => {
//         //         window.isStreamMuted = muteVideo; 

//         //         // 🎙️ ZERO-LATENCY DEEP VOICE CHANGER (Moti Aawaz + Anti-Match DSP)
//         //         function applyDeepVoiceChanger(mediaEl) {
//         //             if (mediaEl.dataset.voiceChanged === 'true') return;
//         //             try {
//         //                 const AudioCtx = window.AudioContext || window.webkitAudioContext;
//         //                 if (!AudioCtx) return;
//         //                 if (!window._customAudioCtx) window._customAudioCtx = new AudioCtx();
//         //                 const ctx = window._customAudioCtx;
//         //                 if (ctx.state === 'suspended') ctx.resume();

//         //                 const source = ctx.createMediaElementSource(mediaEl);

//         //                 // 1. Real-Time Pitch Shifter (Jungle-style Dual Delay Line - 0ms Sync Lag!)
//         //                 const bufferTime = 0.080;
//         //                 const fadeTime = 0.035;
//         //                 const shiftRatio = -0.22; // -22% Pitch Drop (Moti/Bhaari Aawaz)

//         //                 const mod1 = ctx.createOscillator();
//         //                 const mod2 = ctx.createOscillator();
//         //                 const modGain1 = ctx.createGain();
//         //                 const modGain2 = ctx.createGain();
//         //                 const delay1 = ctx.createDelay(1.0);
//         //                 const delay2 = ctx.createDelay(1.0);
//         //                 const fade1 = ctx.createGain();
//         //                 const fade2 = ctx.createGain();
//         //                 const mix = ctx.createGain();

//         //                 // Sawtooth waves for continuous real-time pitch shifting without changing video speed
//         //                 const freq = 1 / (bufferTime - fadeTime);
//         //                 mod1.type = 'sawtooth';
//         //                 mod2.type = 'sawtooth';
//         //                 mod1.frequency.value = freq;
//         //                 mod2.frequency.value = freq;

//         //                 modGain1.gain.value = -shiftRatio * (bufferTime / 2);
//         //                 modGain2.gain.value = -shiftRatio * (bufferTime / 2);

//         //                 delay1.delayTime.value = bufferTime / 2;
//         //                 delay2.delayTime.value = bufferTime / 2;

//         //                 mod1.connect(modGain1);
//         //                 mod2.connect(modGain2);
//         //                 modGain1.connect(delay1.delayTime);
//         //                 modGain2.connect(delay2.delayTime);

//         //                 source.connect(delay1);
//         //                 source.connect(delay2);
//         //                 delay1.connect(fade1);
//         //                 delay2.connect(fade2);

//         //                 fade1.gain.value = 0.55;
//         //                 fade2.gain.value = 0.55;

//         //                 fade1.connect(mix);
//         //                 fade2.connect(mix);

//         //                 mod1.start(0);
//         //                 mod2.start(ctx.currentTime + (bufferTime - fadeTime) / 2);

//         //                 // 2. Heavy Bass Boost (Aawaz ko aur bhaari aur deep banane ke liye)
//         //                 const bassBoost = ctx.createBiquadFilter();
//         //                 bassBoost.type = 'lowshelf';
//         //                 bassBoost.frequency.value = 220;
//         //                 bassBoost.gain.value = 8; // +8dB Heavy Bass

//         //                 // 3. High-Cut Warmth Filter (Patli aawaz aur robotic hiss hatane ke liye)
//         //                 const highCut = ctx.createBiquadFilter();
//         //                 highCut.type = 'lowpass';
//         //                 highCut.frequency.value = 3400;

//         //                 // 4. Dynamics Compressor (Volume barabar aur clear rakhne ke liye)
//         //                 const compressor = ctx.createDynamicsCompressor();
//         //                 compressor.threshold.value = -20;
//         //                 compressor.knee.value = 30;
//         //                 compressor.ratio.value = 8;
//         //                 compressor.attack.value = 0.005;
//         //                 compressor.release.value = 0.150;

//         //                 // Connect Full Pipeline -> Output
//         //                 mix.connect(bassBoost);
//         //                 bassBoost.connect(highCut);
//         //                 highCut.connect(compressor);
//         //                 compressor.connect(ctx.destination);

//         //                 mediaEl.dataset.voiceChanged = 'true';
//         //                 console.log('[🎙️] Deep Voice Changer Activated (100% Sync Locked)');
//         //             } catch (err) {
//         //                 // Fallback: Agar CORS ki wajah se WebAudio block ho, toh micro pitch/formant lagao
//         //                 try {
//         //                     mediaEl.preservesPitch = false;
//         //                     mediaEl.mozPreservesPitch = false;
//         //                     mediaEl.webkitPreservesPitch = false;
//         //                 } catch(e) {}
//         //             }
//         //         }

//         //         setInterval(() => {
//         //             try {
//         //                 const style = document.createElement('style');
//         //                 style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//         //                 document.head.appendChild(style);

//         //                 const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//         //                 const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//         //                 let realVideo = null;

//         //                 mediaElements.forEach(media => { 
//         //                     media.muted = window.isStreamMuted; 
//         //                     media.volume = window.isStreamMuted ? 0.0 : 1.0; 
//         //                     if (!window.isStreamMuted) {
//         //                         applyDeepVoiceChanger(media);
//         //                         if (window._customAudioCtx && window._customAudioCtx.state === 'suspended') {
//         //                             window._customAudioCtx.resume().catch(()=>{});
//         //                         }
//         //                     }
//         //                 });
//         //                 if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//         //                 for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//         //                 if (!realVideo && videos.length > 0) realVideo = videos[0];

//         //                 if (realVideo) { 
//         //                     let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//         //                     playerWrap.style.setProperty('position', 'fixed', 'important');
//         //                     playerWrap.style.setProperty('top', '0px', 'important');
//         //                     playerWrap.style.setProperty('left', '0px', 'important');
//         //                     playerWrap.style.setProperty('width', '100vw', 'important');
//         //                     playerWrap.style.setProperty('height', '100vh', 'important');
//         //                     playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//         //                     playerWrap.style.setProperty('background-color', 'black', 'important');
//         //                     playerWrap.style.setProperty('opacity', '1', 'important');
//         //                     playerWrap.style.setProperty('visibility', 'visible', 'important');
//         //                     playerWrap.style.setProperty('display', 'block', 'important');
//         //                     if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//         //                     realVideo.style.setProperty('object-fit', 'contain', 'important');
//         //                 }
//         //             } catch(err) {}
//         //         }, 500); 
//         //     }, startMuted).catch(() => {});
//         // }

//     } catch (e) { }

//     // FIX: Smart Unmute tab hi chalega jab YAML mein Audio ON ho
//     if (!startMuted && ENABLE_STREAM_AUDIO) { await triggerSmartUnmute(p); await new Promise(r => setTimeout(r, 1000)); }
    
//     // INJECT ALL OVERLAYS NOW
//     await applyAllOverlays(p);
// }

// async function checkPageStatus(p) {
//     if (!p) return { status: 'DEAD' };
    
//     // 🟢 Agar empty URL hai toh isko hamesha HEALTHY declare karo taake Watchdog page ko refresh ya reload na kare
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) {
//         return { status: 'HEALTHY', currentTime: Date.now() / 1000, decodedFrames: 1000 };
//     }

//     try {
//         // Saare iframes ko ek sath check karne ki logic (Parallel Promises)
//         const framePromises = p.frames().map(async (frame) => {
//             if (frame.isDetached()) return null;
//             try {
//                 return await Promise.race([
//                     frame.evaluate(() => {
//                         const bodyText = document.body ? document.body.innerText.toLowerCase() : "";
//                         if (bodyText.includes("stream error") || bodyText.includes("stream unavailable") || bodyText.includes("404") || bodyText.includes("domain is blocked") || bodyText.includes("error: forbidden")) {
//                             return { status: 'CRITICAL_ERROR' };
//                         }
                        
//                         // Video dhundne ki ninja technique
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         for (let v of videos) {
//                             if (v.clientWidth > 10 || !v.paused) {
//                                 let frames = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : (v.webkitDecodedFrameCount || 0);
//                                 return { status: 'HEALTHY', currentTime: v.currentTime, decodedFrames: frames };
//                             }
//                         }
//                         return null;
//                     }),
//                     new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 2000))
//                 ]);
//             } catch (err) { return null; }
//         });

//         const results = await Promise.all(framePromises);
        
//         // Agar kisi ek iframe mein bhi video mil gayi toh HEALTHY return kar do
//         for (let res of results) {
//             if (res && res.status === 'CRITICAL_ERROR') return res;
//             if (res && res.status === 'HEALTHY') return res;
//         }
        
//         return { status: 'LOADING_OR_DEAD' }; 
//     } catch (e) { return { status: 'DEAD' }; }
// }
// // =========================================================================================
// // 🔄 SINGLE-SYSTEM WATCHDOG
// // =========================================================================================
// async function startWatchdog() {
//     let lastTime = -1; 
//     let lastDecodedFrames = -1; 
//     let frozenTimestamp = Date.now();
//     let ticks = 0; let setupTime = Date.now(); 
//     let isWarmup = true; const WARMUP_MS = 15000; 
//     let strikes = 0; 
//     let streamStartTime = Date.now();

//     while (true) {
//         if (!browser || !browser.isConnected()) {
//             console.log('\n[🚨] BROWSER DISCONNECTED -> RESTARTING SYSTEM');
//             return; 
//         }

//         let currentUrlStr = urlList[currentUrlIndex].url;
//         let activeStatus = await checkPageStatus(page);

//         if (phaseEndTime && Date.now() >= phaseEndTime) {
//             if (currentPhaseIndex + 1 < phases.length) {
//                 console.log(`\n[⏰] PHASE TIME UP! Switching to Next Phase...`);
//                 currentPhaseIndex++; urlList = phases[currentPhaseIndex].urls; currentUrlIndex = 0;
//                 currentUrlStr = urlList[currentUrlIndex].url;
//                 phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//                 activeStatus.status = 'PHASE_CHANGE'; 
//             } else { phaseEndTime = null; }
//         }

//         if (activeStatus.status === 'DEAD' || activeStatus.status === 'CRITICAL_ERROR' || activeStatus.status === 'LOADING_OR_DEAD') {
//             strikes++;
//             if (strikes < 5) {
//                 console.log(`[⚠️] WARNING: Stream reported ${activeStatus.status} (Strike ${strikes}/5). Verifying...`);
//                 await new Promise(r => setTimeout(r, 2000));
//                 continue; 
//             } else {
//                 activeStatus.status = 'DEAD'; 
//             }
//         } else {
//             strikes = 0; 
//         }

//         if (activeStatus.status === 'HEALTHY' && !isWarmup) {
//             let elapsedMs = Date.now() - streamStartTime;
//             let isExempted = NO_REFRESH_DOMAINS.some(domain => currentUrlStr.includes(domain));
//             if (elapsedMs > FORCE_REFRESH_MS && !isExempted) { activeStatus.status = 'FORCE_REFRESH'; }
//         }

//         if (activeStatus.status === 'HEALTHY') {
//             let isTimeStuck = (lastTime !== -1 && activeStatus.currentTime === lastTime && lastDecodedFrames === activeStatus.decodedFrames);
            
//             if (isTimeStuck) {
//                 // 🛡️ PATIENCE BOOST: 20 seconds tak buffer/freeze bardasht karega!
//                 if (Date.now() - frozenTimestamp > 20000) { activeStatus.status = 'FROZEN'; }
//             } else {
//                 lastTime = activeStatus.currentTime; 
//                 lastDecodedFrames = activeStatus.decodedFrames; 
//                 frozenTimestamp = Date.now();
                
//                 await hideLoadingUI(page); 
//                 for (const frame of page.frames()) {
//                     try { 
//                         if (!frame.isDetached()) { 
//                             frame.evaluate((audioOn) => { 
//                                 window.isStreamMuted = !audioOn; 
//                                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(m => { m.muted = !audioOn; m.volume = audioOn ? 1.0 : 0.0; }); 
//                             }, ENABLE_STREAM_AUDIO).catch(()=>{}); 
//                         } 
//                     } catch(e) {}
//                 }
//             }
//         }

//         ticks++;
//         if (ticks === 1 || ticks % 15 === 0) {
//             console.log(`\n==================================================`);
//             console.log(`[💓] STREAM HEARTBEAT: Status is ${activeStatus.status} | Time: ${activeStatus.currentTime !== undefined ? activeStatus.currentTime.toFixed(1) + 's' : 'N/A'} | Frames: ${activeStatus.decodedFrames !== undefined ? activeStatus.decodedFrames : 'N/A'}`);
//             console.log(`[▶️] CURRENTLY LIVE   : Server [${currentUrlIndex}] -> ${currentUrlStr}`);
//             console.log(`==================================================\n`);
//         }

//         if (activeStatus.status === 'FROZEN' || activeStatus.status === 'DEAD' || activeStatus.status === 'FORCE_REFRESH' || activeStatus.status === 'PHASE_CHANGE') {
            
//             strikes = 0; 
            
//             if (isWarmup && (Date.now() - setupTime < WARMUP_MS)) { 
//                 console.log(`[⏳] Ignoring ${activeStatus.status} because stream is in WARM-UP phase.`);
//                 await new Promise(r => setTimeout(r, 2000)); continue; 
//             }

//             console.log(`\n[!] ❌ WATCHDOG ACTION: ${activeStatus.status}. RELOADING PAGE...`);
//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch (e) {}

//             if (activeStatus.status !== 'PHASE_CHANGE' && activeStatus.status !== 'FORCE_REFRESH') {
//                 currentUrlIndex = (currentUrlIndex + 1) % urlList.length;
//             }
            
//             currentUrlStr = urlList[currentUrlIndex].url;

//             try { 
//                 await page.goto('about:blank'); 
//                 await showLoadingUI(page, "SWITCHING SERVER", "Connecting to a new stream...");
//             } catch(e) {}
            
//             try {
//                 await page.goto(currentUrlStr, { waitUntil: 'domcontentloaded', timeout: 60000 });
//                 await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
                
//                 await initializeVideo(page, false); 
                
//                 const activeVisualReady = await waitForActiveVisualReady(page);
//                 if (activeVisualReady) await hideLoadingUI(page);
//             } catch(e) { console.log(`[❌] Navigation Failed. Retrying next tick.`); }
            
//             setupTime = Date.now(); isWarmup = true; streamStartTime = Date.now(); 
//             lastTime = -1; lastDecodedFrames = -1; frozenTimestamp = Date.now();

//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {}
//         } 
//         await new Promise(r => setTimeout(r, 2000)); 
//     }
// }

// async function startDirectStreaming() {
//     console.log(`[*] Starting OBS Studio...`); setupOBSConfig();
//     obsProcess = spawn('obs', ['--startstreaming', '--minimize-to-tray']);
    
//     obsProcess.stdout.on('data', (data) => console.log(`[OBS]: ${data.toString().trim()}`));
//     obsProcess.stderr.on('data', (data) => {
//         const msg = data.toString().trim(); if (msg.includes('error') || msg.includes('fail')) console.log(`[OBS Error]: ${msg}`);
//     });

//     if (ENABLE_BACKGROUND_AUDIO) {
//         const bgAudiosInput = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100';
//         const audioConfigs = bgAudiosInput.split(',').map(a => a.trim()).filter(a => a.length > 0);
        
//         for (let config of audioConfigs) {
//             let parts = config.split('::');
//             let audioFile = parts[0].trim();
//             let rawVolume = parts.length > 1 ? parts[1].trim() : '100';
            
//             let tempPath = path.join(process.cwd(), audioFile);
//             if (fs.existsSync(tempPath)) {
//                 let volNumber = parseInt(rawVolume, 10); if (isNaN(volNumber)) volNumber = 100;
//                 let ffplayVolume = volNumber / 100;
//                 let aProc = spawn('ffplay', ['-nodisp', '-loop', '0', '-loglevel', 'warning', '-af', `volume=${ffplayVolume}`, tempPath]);
//                 audioProcesses.push(aProc);
//                 console.log(`[🎵] Playing Background Audio: ${audioFile} at ${volNumber}% volume`);
//             } else {
//                 console.log(`[❌] Background Audio NOT found: ${audioFile}`);
//             }
//         }
//     }

//     console.log('[*] Waiting for OBS to initialize...');
//     await new Promise(r => setTimeout(r, 6000));

//     let isObsConnected = false;
//     for (let attempt = 1; attempt <= 15; attempt++) {
//         try {
//             await Promise.race([obs.connect('ws://127.0.0.1:4455', 'secret'), new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 3000))]);
//             isObsConnected = true; console.log('[+] OBS Connected!'); break;
//         } catch (e) { await new Promise(r => setTimeout(r, 2000)); }
//     }

//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch(e){} }

// browserArgs = [
//         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
//         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
//         /* 🚨 REMOVED: '--disable-web-security' (This was triggering the fake block) */
//         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
//         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
//         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2,PreloadMediaEngagementData,MediaEngagementBypassAutoplayPolicies',
//         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
//         // 🟢 KING1 FIX: Force Chrome to use the default ALSA audio device (PulseAudio)
//         '--alsa-output-device=default'
//     ];
//     if (PROXY_ENGINE.includes('Cloudflare')) browserArgs.push('--proxy-server=socks5://127.0.0.1:40000');

//     browser = await createBrowserInstance(browserArgs); 
//     page = (await browser.pages())[0];

//     browser.on('targetcreated', async (target) => { if (target.type() === 'page') { const newPage = await target.page(); setTimeout(async () => { if (newPage && newPage !== page) { try { await newPage.close(); } catch(e) {} } }, 500); } });

//     await setupNetworkAdBlocker(page);
//     await applyPreloadFirewall(page);
//     await page.bringToFront(); 

//     try { await page.goto(urlList[currentUrlIndex].url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) {}
//     await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
//     await initializeVideo(page, false); 
    
//     const activeVisualReady = await waitForActiveVisualReady(page);
//     if (activeVisualReady) await hideLoadingUI(page); 
    
//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {} }

//     console.log(`\n[🎥] INITIAL CAPTURE STATUS: Ready to Broadcast`);
//     phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//     await startWatchdog();
// }

// async function mainLoop() {
//     await loadAllPictures(); // 🖼️ Pehle images net se download kar lo aur memory mein save kar lo
//     while (true) {
//         try { await startDirectStreaming(); } 
//         catch (error) {
//             console.error('\n[🚨] FATAL ENGINE ERROR:', error.message);
//             await cleanup();
//             await new Promise(r => setTimeout(r, 3000));
//         }
//     }
// }

// async function cleanup() {
//     try { await obs.disconnect(); } catch (e) { } 
//     if (browser) { try { await browser.close(); } catch(e) { } browser = null; }
//     if (obsProcess) { try { obsProcess.kill('SIGKILL'); } catch(e) { } obsProcess = null; }
//     if (audioProcesses && audioProcesses.length > 0) { audioProcesses.forEach(ap => { try { ap.kill('SIGKILL'); } catch(e) {} }); audioProcesses = []; }
//     try { execSync('pkill -9 obs || true', { stdio: 'ignore' }); execSync('pkill -9 chrome || true', { stdio: 'ignore' }); execSync('pkill -9 puppeteer || true', { stdio: 'ignore' }); execSync('pkill -9 ffplay || true', { stdio: 'ignore' }); } catch (e) { }
// }

// process.on('SIGINT', async () => { await cleanup(); process.exit(0); });

// const exactDurationMs = parseDurationToMs(process.env.CUSTOM_DURATION || 'None');
// if (exactDurationMs) { setTimeout(async () => { await cleanup(); process.exit(0); }, exactDurationMs); } 
// else {
//     // 🔄 SMART HANDOFF SYSTEM: Naya runner jaldi trigger hoga taake usko setup ka poora time mile
//     setTimeout(() => {
//         try {
//             const targetUrls = process.env.TARGET_URLS || 'https://sport4u.online'; 
//             const quality = process.env.STREAM_QUALITY || '110KBps (Balanced 480p)'; 
//             const server = process.env.SERVER_SELECTION || 'None';
//             const format = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
//             const blackOverlayStatus = process.env.ENABLE_BLACK_OVERLAY || 'OFF'; 
//             const blackOverlayOpacity = process.env.BLACK_OVERLAY_OPACITY || '100';
//             const streamAudioStatus = process.env.ENABLE_STREAM_AUDIO || 'ON';
//             const bgAudioStatus = process.env.ENABLE_BACKGROUND_AUDIO || 'ON'; 
//             const bgAudiosInputStatus = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100'; 
//             const picOverlayStatus = process.env.ENABLE_PIC_OVERLAY || 'OFF'; 
//             const textOverlayStatus = process.env.ENABLE_TEXT_OVERLAY || 'ON';
//             const videoOverlayStatus = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
//             const watermarkIconStatus = process.env.WATERMARK_ICON || 'Football ⚽';
//             const videoPositionStatus = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
//             const videoShowStatus = process.env.VIDEO_SHOW_TIME || '10';
//             const videoHideStatus = process.env.VIDEO_HIDE_TIME || '5';
//             const scoreboardMatchesStatus = process.env.SCOREBOARD_MATCHES || 'OFF';
            
//             console.log("[⏳] SMART HANDOFF: Triggering new GitHub Workflow in background...");
//             const cmd = `gh workflow run main.yml -f target_urls="${targetUrls}" -f youtube_stream_key="${YT_KEY}" -f facebook_stream_key="${FB_KEY}" -f stream_format="${format}" -f stream_quality="${quality}" -f server_selection="${server}" -f proxy_engine="${PROXY_ENGINE}" -f enable_black_overlay="${blackOverlayStatus}" -f black_overlay_opacity="${blackOverlayOpacity}" -f enable_stream_audio="${streamAudioStatus}" -f enable_background_audio="${bgAudioStatus}" -f enable_pic_overlay="${picOverlayStatus}" -f pic_urls="${PIC_URLS_INPUT}" -f enable_text_overlay="${textOverlayStatus}" -f watermark_icon="${watermarkIconStatus}" -f center_power_text="${CENTER_POWER_TEXT}" -f enable_video_overlay="${videoOverlayStatus}" -f video_overlay_position="${videoPositionStatus}" -f video_show_time="${videoShowStatus}" -f video_hide_time="${videoHideStatus}" -f background_audios="${bgAudiosInputStatus}" -f scoreboard_matches="${scoreboardMatchesStatus}" -f custom_duration="None"`;
//             execSync(cmd, { stdio: 'inherit' });
            
//             // 8 Minutes (480000ms) overlap time for new runner setup and OBS takeover
//             setTimeout(async () => { 
//                 console.log("[🔄] Handoff Time! Stopping old stream to let the new runner take over instantly.");
//                 await cleanup(); 
//                 process.exit(0); 
//             }, 480000); 
//         } catch (err) { }
//     }, 21000000); // Trigger at 5 hours 50 minutes (21000000ms)
// }

// mainLoop();






































 // ==================== maloom nahey k yeh orignal code ya iss see bilkul neechey walah ================

// ======================
// ==============




// const puppeteer = require('puppeteer-extra');
// const StealthPlugin = require('puppeteer-extra-plugin-stealth');
// puppeteer.use(StealthPlugin());

// const fs = require('fs');
// const path = require('path');
// const os = require('os');
// const { spawn, execSync } = require('child_process');
// const { OBSWebSocket } = require('obs-websocket-js'); 

// // =========================================================================================
// // 🛡️ GLOBAL CRASH PREVENTION SHIELD
// // =========================================================================================
// process.on('uncaughtException', (err) => {
//     console.error('\n========================================');
//     console.error('[💥] UNCAUGHT EXCEPTION');
//     console.error(err);
//     console.error('========================================\n');
// });

// process.on('unhandledRejection', (reason) => {
//     console.error('\n========================================');
//     console.error('[💥] UNHANDLED REJECTION');
//     console.error(reason);
//     console.error('========================================\n');
// });

// const obs = new OBSWebSocket(); 

// // =========================================================================================
// // ⏱️ BIG VARIABLE: FORCE AUTO-REFRESH TIME
// // =========================================================================================
// const FORCE_REFRESH_MINUTES = 9; 
// const FORCE_REFRESH_MS = FORCE_REFRESH_MINUTES * 60 * 1000;
// const NO_REFRESH_DOMAINS = ['youtube.com', 'facebook.com', 'streamed.pk', 'cricstreams.', 'sport4u.online', 'website-vercel-helper-d-jaja-3-2.vercel.app', 'websitestream.netlify.app'];

// // =========================================================================================
// // 🛠️ OUR CUSTOM OVERLAY ENV VARIABLES
// // =========================================================================================
// const selectedQuality = process.env.STREAM_QUALITY || 'Original (1080p Max)';
// const selectedFormat = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
// const ENABLE_BLACK_OVERLAY = process.env.ENABLE_BLACK_OVERLAY || 'OFF';
// const BLACK_OVERLAY_OPACITY = process.env.BLACK_OVERLAY_OPACITY || '100';
// const ENABLE_STREAM_AUDIO = process.env.ENABLE_STREAM_AUDIO !== 'OFF';
// const ENABLE_BACKGROUND_AUDIO = process.env.ENABLE_BACKGROUND_AUDIO === 'ON'; 
// const ENABLE_PIC_OVERLAY = process.env.ENABLE_PIC_OVERLAY === 'ON';
// const ENABLE_TEXT_OVERLAY = process.env.ENABLE_TEXT_OVERLAY === 'ON';
// const VIDEO_OVERLAY_MODE = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
// const VIDEO_OVERLAY_POSITION = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
// const VIDEO_SHOW_TIME = parseInt(process.env.VIDEO_SHOW_TIME) || 10;
// const VIDEO_HIDE_TIME = parseInt(process.env.VIDEO_HIDE_TIME) || 5;

// const WATERMARK_ICON_INPUT = process.env.WATERMARK_ICON || 'Football ⚽';
// const CENTER_POWER_TEXT = process.env.CENTER_POWER_TEXT || 'None';
// let MATCH_ICON = '⚽';
// if (WATERMARK_ICON_INPUT.includes('Cricket')) MATCH_ICON = '🏏';
// else if (WATERMARK_ICON_INPUT.includes('Both')) MATCH_ICON = '⚽ 🏏';

// const SERVER_SELECTION = process.env.SERVER_SELECTION || 'None';
// const PROXY_ENGINE = process.env.PROXY_ENGINE || 'Cloudflare WARP (Recommended)';

// const YT_KEY = process.env.YOUTUBE_KEY || '';
// const FB_KEY = process.env.FACEBOOK_KEY || '';
// const PIC_URLS_INPUT = process.env.PIC_URLS || '';

// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH UEFA NATIONS LEAGUE)
// // =========================================================================================
// // const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// // const TEAM_DB = {
// //     // --- UEFA NATIONS LEAGUE A GROUPS ---
// //     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' },
// //     3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
// //     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
// //     7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
// //     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' },
// //     11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
// //     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' },
// //     15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

// //     // --- OTHER TOP COUNTRIES ---
// //     21: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 22: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
// //     23: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 24: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
// //     25: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 26: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
// //     27: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 28: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
// //     29: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 30: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

// //     // --- CLUBS (Original Wikimedia SVGs - No Size Errors) ---
// //     51: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
// //     52: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
// //     53: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
// //     54: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
// //     55: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
// //     56: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
// //     57: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
// //     58: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
// //     59: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
// //     60: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
// //     61: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' }
// // };


// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH ALL UEFA LEAGUES A, B, C, D)
// // =========================================================================================
// const SCOREBOARD_LEAGUE = process.env.SCOREBOARD_LEAGUE || 'OFF';
// const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// const TEAM_DB = {
//     // --- UEFA LEAGUE A ---
//     // Group A1
//     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' }, 3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
//     // Group A2
//     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' }, 7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
//     // Group A3
//     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' }, 11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
//     // Group A4
//     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' }, 15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

//     // --- UEFA LEAGUE B ---
//     // Group B1
//     17: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 18: { name: 'Switzerland', flag: 'https://flagcdn.com/w40/ch.png' }, 19: { name: 'Slovenia', flag: 'https://flagcdn.com/w40/si.png' }, 20: { name: 'North Macedonia', flag: 'https://flagcdn.com/w40/mk.png' },
//     // Group B2
//     21: { name: 'Hungary', flag: 'https://flagcdn.com/w40/hu.png' }, 22: { name: 'Ukraine', flag: 'https://flagcdn.com/w40/ua.png' }, 23: { name: 'Georgia', flag: 'https://flagcdn.com/w40/ge.png' }, 24: { name: 'Northern Ireland', flag: 'https://flagcdn.com/w40/gb-nir.png' },
//     // Group B3
//     25: { name: 'Israel', flag: 'https://flagcdn.com/w40/il.png' }, 26: { name: 'Austria', flag: 'https://flagcdn.com/w40/at.png' }, 27: { name: 'Republic of Ireland', flag: 'https://flagcdn.com/w40/ie.png' }, 28: { name: 'Kosovo', flag: 'https://flagcdn.com/w40/xk.png' },
//     // Group B4
//     29: { name: 'Poland', flag: 'https://flagcdn.com/w40/pl.png' }, 30: { name: 'Bosnia and Herzegovina', flag: 'https://flagcdn.com/w40/ba.png' }, 31: { name: 'Romania', flag: 'https://flagcdn.com/w40/ro.png' }, 32: { name: 'Sweden', flag: 'https://flagcdn.com/w40/se.png' },

//     // --- UEFA LEAGUE C ---
//     // Group C1
//     33: { name: 'Albania', flag: 'https://flagcdn.com/w40/al.png' }, 34: { name: 'Finland', flag: 'https://flagcdn.com/w40/fi.png' }, 35: { name: 'Belarus', flag: 'https://flagcdn.com/w40/by.png' }, 36: { name: 'San Marino', flag: 'https://flagcdn.com/w40/sm.png' },
//     // Group C2
//     37: { name: 'Montenegro', flag: 'https://flagcdn.com/w40/me.png' }, 38: { name: 'Armenia', flag: 'https://flagcdn.com/w40/am.png' }, 39: { name: 'Cyprus', flag: 'https://flagcdn.com/w40/cy.png' }, 40: { name: 'Latvia', flag: 'https://flagcdn.com/w40/lv.png' },
//     // Group C3
//     41: { name: 'Kazakhstan', flag: 'https://flagcdn.com/w40/kz.png' }, 42: { name: 'Slovakia', flag: 'https://flagcdn.com/w40/sk.png' }, 43: { name: 'Faroe Islands', flag: 'https://flagcdn.com/w40/fo.png' }, 44: { name: 'Moldova', flag: 'https://flagcdn.com/w40/md.png' },
//     // Group C4
//     45: { name: 'Iceland', flag: 'https://flagcdn.com/w40/is.png' }, 46: { name: 'Bulgaria', flag: 'https://flagcdn.com/w40/bg.png' }, 47: { name: 'Estonia', flag: 'https://flagcdn.com/w40/ee.png' }, 48: { name: 'Luxembourg', flag: 'https://flagcdn.com/w40/lu.png' },

//     // --- UEFA LEAGUE D ---
//     // Group D1
//     49: { name: 'Malta', flag: 'https://flagcdn.com/w40/mt.png' }, 50: { name: 'Gibraltar', flag: 'https://flagcdn.com/w40/gi.png' }, 51: { name: 'Andorra', flag: 'https://flagcdn.com/w40/ad.png' },
//     // Group D2
//     52: { name: 'Lithuania', flag: 'https://flagcdn.com/w40/lt.png' }, 53: { name: 'Azerbaijan', flag: 'https://flagcdn.com/w40/az.png' }, 54: { name: 'Liechtenstein', flag: 'https://flagcdn.com/w40/li.png' },

//     // --- OTHER TOP COUNTRIES ---
//     61: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 62: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
//     63: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 64: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
//     65: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 66: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
//     67: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 68: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
//     69: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 70: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

//     // --- CLUBS ---
//     81: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
//     82: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     83: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     84: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     85: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
//     86: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     87: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     88: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
//     89: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     90: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
//     91: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' },




// // --- PREMIER LEAGUE ---
//     101: { name: 'AFC Bournemouth', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     102: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     103: { name: 'Aston Villa', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     104: { name: 'Brentford', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     105: { name: 'Brighton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     106: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     107: { name: 'Coventry City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     108: { name: 'Crystal Palace', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     109: { name: 'Everton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     110: { name: 'Fulham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     111: { name: 'Hull City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     112: { name: 'Ipswich Town', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     113: { name: 'Leeds United', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     114: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' }, 
//     115: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     116: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     117: { name: 'Newcastle', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     118: { name: 'Nott\'m Forest', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     119: { name: 'Sunderland', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     120: { name: 'Tottenham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LALIGA ---
//     121: { name: 'Athletic Club', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     122: { name: 'Atletico Madrid', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     123: { name: 'CA Osasuna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     124: { name: 'Deportivo Alaves', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     125: { name: 'Elche CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     126: { name: 'FC Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     127: { name: 'Getafe CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     128: { name: 'Levante UD', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     129: { name: 'Malaga CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     130: { name: 'Rayo Vallecano', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     131: { name: 'RC Celta', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     132: { name: 'Deportivo La Coruna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     133: { name: 'Espanyol', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     134: { name: 'Real Betis', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     135: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' },
//     136: { name: 'Racing Santander', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     137: { name: 'Real Sociedad', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     138: { name: 'Sevilla FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     139: { name: 'Valencia CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     140: { name: 'Villarreal CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- BUNDESLIGA ---
//     141: { name: 'FC Koln', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     142: { name: 'Union Berlin', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     143: { name: 'Mainz 05', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     144: { name: 'Bayer Leverkusen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     145: { name: 'Borussia Dortmund', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     146: { name: 'M\'gladbach', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     147: { name: 'Eintracht Frankfurt', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     148: { name: 'FC Augsburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     149: { name: 'FC Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' },
//     150: { name: 'Schalke 04', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     151: { name: 'Hamburger SV', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     152: { name: 'RB Leipzig', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     153: { name: 'SC Freiburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     154: { name: 'SC Paderborn', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     155: { name: 'SV Elversberg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     156: { name: 'Werder Bremen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     157: { name: 'TSG Hoffenheim', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     158: { name: 'VfB Stuttgart', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LIGUE 1 ---
//     159: { name: 'AJ Auxerre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     160: { name: 'Angers SCO', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     161: { name: 'AS Monaco', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     162: { name: 'ES Troyes', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     163: { name: 'FC Lorient', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     164: { name: 'Le Havre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     165: { name: 'Le Mans', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     166: { name: 'LOSC Lille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     167: { name: 'OGC Nice', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     168: { name: 'Marseille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     169: { name: 'Lyon', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     170: { name: 'Paris FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     171: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     172: { name: 'RC Lens', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     173: { name: 'Strasbourg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     174: { name: 'Stade Brestois', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     175: { name: 'Stade Rennais', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     176: { name: 'Toulouse FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- CRICKET (OFFICIAL COUNTRY FLAGS) ---
//     201: { name: 'Afghanistan', flag: 'https://flagcdn.com/w40/af.png' }, 202: { name: 'Australia', flag: 'https://flagcdn.com/w40/au.png' },
//     203: { name: 'Bangladesh', flag: 'https://flagcdn.com/w40/bd.png' }, 204: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' },
//     205: { name: 'India', flag: 'https://flagcdn.com/w40/in.png' }, 206: { name: 'Ireland', flag: 'https://flagcdn.com/w40/ie.png' },
//     207: { name: 'New Zealand', flag: 'https://flagcdn.com/w40/nz.png' }, 208: { name: 'Pakistan', flag: 'https://flagcdn.com/w40/pk.png' },
//     209: { name: 'South Africa', flag: 'https://flagcdn.com/w40/za.png' }, 210: { name: 'Sri Lanka', flag: 'https://flagcdn.com/w40/lk.png' },
//     211: { name: 'West Indies', flag: 'https://flagcdn.com/w40/jm.png' }, 212: { name: 'Zimbabwe', flag: 'https://flagcdn.com/w40/zw.png' },
//     213: { name: 'Canada', flag: 'https://flagcdn.com/w40/ca.png' }, 214: { name: 'Namibia', flag: 'https://flagcdn.com/w40/na.png' },
//     215: { name: 'Nepal', flag: 'https://flagcdn.com/w40/np.png' }, 216: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
//     217: { name: 'Oman', flag: 'https://flagcdn.com/w40/om.png' }, 218: { name: 'Papua New Guinea', flag: 'https://flagcdn.com/w40/pg.png' },
//     219: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 220: { name: 'UAE', flag: 'https://flagcdn.com/w40/ae.png' },
//     221: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }
// };


// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)

// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)
// // =========================================================================================
// let picSequenceData = []; // Ab sirf string nahi, objects save honge { src, duration }

// async function loadAllPictures() {
//     if (!ENABLE_PIC_OVERLAY) return;
//     picSequenceData = [];
    
//     // 1. Local Images (2 Seconds = 2000ms)
//     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
//     let seqIndex = 1;
//     while(true) {
//         let found = false;
//         for (let ext of possiblePicExts) {
//             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
//             if (fs.existsSync(tempPath)) {
//                 let extName = ext.replace('.', '');
//                 if (extName === 'jpg') extName = 'jpeg';
//                 const base64Data = fs.readFileSync(tempPath).toString('base64');
//                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
//                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
//                 found = true;
//                 break;
//             }
//         }
//         if (!found) break; 
//         seqIndex++;
//     }

//     // 2. URL Images Download (1 Second = 1000ms)
//     const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.startsWith('http'));
//     for (let i = 0; i < urls.length; i++) {
//         try {
//             console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
//             const resp = await fetch(urls[i]);
//             const arrayBuffer = await resp.arrayBuffer();
//             const base64Data = Buffer.from(arrayBuffer).toString('base64');
//             const contentType = resp.headers.get('content-type') || 'image/jpeg';
//             picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
//             console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
//         } catch(e) {
//             console.log(`[❌] Failed to download URL Pic ${i+1}: ${urls[i]}`);
//         }
//     }
// }


// // async function loadAllPictures() {
// //     if (!ENABLE_PIC_OVERLAY) return;
// //     picSequenceData = [];
    
// //     // 1. Local Images (2 Seconds = 2000ms)
// //     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
// //     let seqIndex = 1;
// //     while(true) {
// //         let found = false;
// //         for (let ext of possiblePicExts) {
// //             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
// //             if (fs.existsSync(tempPath)) {
// //                 let extName = ext.replace('.', '');
// //                 if (extName === 'jpg') extName = 'jpeg';
// //                 const base64Data = fs.readFileSync(tempPath).toString('base64');
// //                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
// //                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
// //                 found = true;
// //                 break;
// //             }
// //         }
// //         if (!found) break; 
// //         seqIndex++;
// //     }

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     // const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.length > 0);

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     const urls = PIC_URLS_INPUT.split('::').map(u => u.trim()).filter(u => u.length > 0);
    
// //     for (let i = 0; i < urls.length; i++) {
// //         try {
// //             if (urls[i].startsWith('data:image')) {
// //                 // Agar input pehle se Base64 hai, toh seedha add kar do (Download ki zaroorat nahi)
// //                 picSequenceData.push({ src: urls[i], duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded Base64 Pic ${i+1} (1s)`);
                
// //             } else if (urls[i].startsWith('http')) {
// //                 // Agar normal URL hai, toh fetch karke Base64 banalo
// //                 console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
// //                 const resp = await fetch(urls[i]);
// //                 const arrayBuffer = await resp.arrayBuffer();
// //                 const base64Data = Buffer.from(arrayBuffer).toString('base64');
// //                 const contentType = resp.headers.get('content-type') || 'image/jpeg';
                
// //                 picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
// //             }
// //         } catch(e) {
// //             console.log(`[❌] Failed to process Pic ${i+1}`);
// //         }
// //     }
// // }


// // =========================================================================================
// // 🎬 VIDEO OVERLAY PRELOAD (Base64)
// // =========================================================================================
// let videoOverlayBase64 = null;
// if (VIDEO_OVERLAY_MODE !== 'OFF') {
//     const videoOverlayPath = path.join(process.cwd(), 'video', 'video1.mp4'); 
//     if (fs.existsSync(videoOverlayPath)) {
//         const base64Data = fs.readFileSync(videoOverlayPath).toString('base64');
//         videoOverlayBase64 = `data:video/mp4;base64,${base64Data}`;
//         console.log(`[🎬] Found Video Overlay: video1.mp4 loaded into memory successfully.`);
//     } else {
//         console.log(`[🎬] Video Overlay NOT found. Skipping video overlay function.`);
//     }
// }

// let RES_W = 1920, RES_H = 1080, BITRATE = 5000;
// if (selectedQuality === '360p') { RES_W = 640; RES_H = 360; BITRATE = 800; }
// else if (selectedQuality === '480p') { RES_W = 854; RES_H = 480; BITRATE = 1500; }
// else if (selectedQuality === '720p') { RES_W = 1280; RES_H = 720; BITRATE = 3000; }
// else if (selectedQuality === '1080p') { RES_W = 1920; RES_H = 1080; BITRATE = 4500; }

// if (selectedFormat.includes('Shorts')) { let temp = RES_W; RES_W = RES_H; RES_H = temp; }
// console.log(`[🚀] Smart Engine Locked to: ${RES_W}x${RES_H} @ ${BITRATE}kbps`);

// // =========================================================================================
// // 🔄 DYNAMIC URL PARSER & PHASE SCHEDULER
// // =========================================================================================
// function parseDurationToMs(str) {
//     if (!str || str.toLowerCase() === 'none') return null;
//     let ms = 0; const hMatch = str.match(/(\d+)\s*h/i); const mMatch = str.match(/(\d+)\s*m/i);
//     if (hMatch) ms += parseInt(hMatch[1]) * 60 * 60 * 1000;
//     if (mMatch) ms += parseInt(mMatch[1]) * 60 * 1000;
//     return ms > 0 ? ms : null;
// }

// let rawUrls = (process.env.TARGET_URLS || '').trim();
// let IS_EMPTY_URL = false; // 🟢 Naya flag

// // Agar input empty hai ya kisi ne "None" likha hai
// if (rawUrls === '' || rawUrls.toLowerCase() === 'none') {
//     rawUrls = 'about:blank::None'; // Black blank page set karega
//     IS_EMPTY_URL = true; // 🟢 Flag ON kar diya
// }

// let phases = [];
// rawUrls.split('|').forEach(phaseStr => {
//     let parts = phaseStr.split('::');
//     let urlsPart = parts[0].trim();
//     let durationPart = parts.length > 1 ? parts[1].trim() : 'None';
    
//     let phaseUrls = urlsPart.split(',').map(u => {
//     let trimmed = u.trim();
//     let hangThreshold = 8000; 
//     if (trimmed.startsWith('!')) { hangThreshold = 20000; trimmed = trimmed.substring(1); }
//     // 🟢 UPDATE: Agar 'about:blank' hai toh uske aage https:// mat lagao
//     if (!trimmed.startsWith('http') && trimmed !== 'about:blank') trimmed = 'https://' + trimmed;
//     return { url: trimmed, hangTime: hangThreshold };
// }).filter(u => u.url !== 'https://');
    
//     if (phaseUrls.length > 0) {
//         phases.push({ urls: phaseUrls, durationStr: durationPart, durationMs: parseDurationToMs(durationPart) });
//     }
// });

// if (phases.length === 0) {
//     phases.push({ urls: [{ url: 'https://dadocric.st/player.php?id=starsp3&v=m', hangTime: 8000 }], durationStr: 'None', durationMs: null });
// }

// let currentPhaseIndex = 0;
// let urlList = phases[currentPhaseIndex].urls;
// let currentUrlIndex = 0;
// let phaseEndTime = null;

// console.log(`\n[📅] TOTAL SCHEDULED MATCHES/PHASES: ${phases.length}`);
// phases.forEach((p, i) => console.log(`  -> Phase ${i + 1}: ${p.urls.length} URLs | Duration: ${p.durationStr}`));

// // Single System Variables
// let browserArgs = []; 
// let browser = null; 
// let page = null;
// let obsProcess = null; let audioProcesses = [];

// async function createBrowserInstance(args) {
//     return await puppeteer.launch({
//         headless: false, 
//         defaultViewport: { width: RES_W, height: RES_H },
//         ignoreDefaultArgs: ['--enable-automation'], 
//         args: args
//     });
// }

// // =========================================================================================
// // 🛡️ OVERLAYS (Restored to Original)
// // =========================================================================================
// async function injectBlackOverlay(page) {
//     if (!page || ENABLE_BLACK_OVERLAY === 'OFF') return;
//     try {
//         await page.evaluate((overlayMode, opacityVal) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-black-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-black-overlay';
                        
//                         let rawOpacity = parseInt(opacityVal);
//                         let mainOpacity = rawOpacity > 100 ? 1 : (rawOpacity / 100);
//                         let baseCss = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; pointer-events: none !important; z-index: 2147483646 !important; opacity: ${mainOpacity} !important;`;
                        
//                         if (overlayMode.includes('Borders')) {
//                             container.style.cssText = baseCss;
//                             const topBlock = document.createElement('div'); topBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 40% !important; background-color: #000000 !important;`;
//                             const bottomBlock = document.createElement('div'); bottomBlock.style.cssText = `position: absolute !important; bottom: 0 !important; left: 0 !important; width: 100% !important; height: 30% !important; background-color: #000000 !important;`;
//                             const leftBlock = document.createElement('div'); leftBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 20% !important; height: 100% !important; background-color: #000000 !important;`;
//                             const rightBlock = document.createElement('div'); rightBlock.style.cssText = `position: absolute !important; top: 0 !important; right: 0 !important; width: 40% !important; height: 100% !important; background-color: #000000 !important;`;
//                             container.appendChild(topBlock); container.appendChild(bottomBlock); container.appendChild(leftBlock); container.appendChild(rightBlock);
//                         } else if (overlayMode.includes('Full Black')) { 
//                             container.style.cssText = baseCss + `background-color: #000000 !important;`; 
//                         } else if (overlayMode.includes('Tiny Holes')) { 
//                             let holeSize = 1;
//                             let extraDim = 0;
                            
//                             // Agar 100% se zyada ho, toh holes shrink honge aur overall shade dark hoga
//                             if (rawOpacity > 100) {
//                                 holeSize = Math.max(0.1, 1 - ((rawOpacity - 100) / 100)); // Shrinks hole physical size
//                                 extraDim = Math.min(1, (rawOpacity - 100) / 100);         // Increases background darkness
//                             }
                            
//                             // Updated Tiny Holes Pattern
//                             container.style.cssText = baseCss + `background-image: radial-gradient(circle, transparent ${holeSize}px, #000000 ${holeSize + 0.5}px) !important; background-size: 6px 6px !important; background-color: rgba(0, 0, 0, ${extraDim}) !important;`; 
                            
//                             // Aggressive Dimmer for 100+ Opacity
//                             if (rawOpacity > 100) {
//                                 const darkBlanket = document.createElement('div');
//                                 darkBlanket.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 100% !important; background-color: rgba(0, 0, 0, ${extraDim * 0.7}) !important; pointer-events: none !important; border: none !important; z-index: 1 !important;`;
//                                 container.appendChild(darkBlanket);
//                             }
//                         }
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, ENABLE_BLACK_OVERLAY, BLACK_OVERLAY_OPACITY);
//     } catch (e) {}
// }

// async function injectOfficialWatermark(page) {
//      if (!page || !ENABLE_TEXT_OVERLAY) return;
//      try {
//         await page.evaluate((icon, powerText) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-watermark')) {
//                         const overlay = document.createElement('div'); overlay.id = 'sport4u-watermark';

//                         let powerTextHTML = '';
//                         if (powerText && powerText.toLowerCase() !== 'none' && powerText.trim() !== '') {
//                             powerTextHTML = `
//                                 <div style="
//                                     display: inline-block;
//                                     font-size: 5.5vmin; 
//                                     font-weight: 900; 
//                                     text-transform: uppercase;
//                                     letter-spacing: 3px;
//                                     margin-bottom: 2vh;
//                                     padding: 1.2vh 4vw;
//                                     border-radius: 12px;
//                                     color: #ffffff; /* Solid White Text for 100% visibility */
//                                     text-shadow: 2px 2px 4px rgba(0,0,0,1), 0 0 15px rgba(255,255,255,0.6);
//                                     /* Box ka background jo color change karega */
//                                     background: linear-gradient(90deg, rgba(229, 9, 20, 0.85), rgba(255, 115, 0, 0.85), rgba(122, 0, 255, 0.85), rgba(229, 9, 20, 0.85));
//                                     background-size: 200% auto;
//                                     border: 2px solid rgba(255, 255, 255, 0.5);
//                                     box-shadow: 0 10px 25px rgba(0, 0, 0, 0.9), 0 0 25px rgba(255, 115, 0, 0.6);
//                                     animation: bgBoxShift 3s linear infinite, floatPulse 4s ease-in-out infinite;
//                                 ">
//                                     ${powerText}
//                                 </div>
//                             `;
//                         }

//                         overlay.innerHTML = `
//                             <div style="
//                                 font-size: 3.5vmin; 
//                                 margin-top: 2vh; 
//                                 color: #dddddd; 
//                                 text-shadow: 1px 1px 2px #000; 
//                                 text-align: center;
//                                 padding: 3vh;
//                                 border-radius: 15px;
//                                 background: linear-gradient(270deg, #1a0b1c, #0d1a26, #1c110a, #0a1c13, #1c0a0a);
//                                 background-size: 800% 800%;
//                                 animation: moveBg 12s ease infinite, colorShift 120s linear infinite;
//                             ">
//                                 ${powerTextHTML}

//                                 <div style="font-weight: bold; margin-bottom: 1vh;">Guys, please support me ❤️🙏</div>
//                                 <div style="font-size: 2.8vmin; color: #ffffff; font-style: italic; opacity: 0.95;">
//                                     "Before you skip this video, please check the pinned comment... Without it, my hard work feels incomplete. 😢👇"
//                                 </div>
                                
//                                 <div style="
//                                     display: flex;
//                                     justify-content: flex-end;
//                                     padding-right: 4%;
//                                     margin-top: 1.6vh;
//                                 ">
//                                     <div style="
//                                         display: inline-flex;
//                                         align-items: center;
//                                         gap: 6px;
//                                         background: linear-gradient(180deg, #0f3d29 0%, #061f14 100%);
//                                         border: 1.5px solid #d4af37;
//                                         color: #f3d478;
//                                         font-family: 'Georgia', serif;
//                                         font-weight: 700;
//                                         font-size: 2vmin;
//                                         letter-spacing: 1px;
//                                         padding: 0.5vh 2.2vw;
//                                         border-radius: 50px;
//                                         box-shadow: 0 4px 14px rgba(0, 0, 0, 0.7), 0 0 12px rgba(46, 204, 113, 0.25);
//                                     ">
//                                         TRUSTED & VERIFIED <span style="color: #4ade80; font-family: sans-serif; font-weight: 900;">✔</span>
//                                     </div>
//                                 </div>
//                             </div>

//                             <style>
//                                 @keyframes moveBg { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
//                                 @keyframes colorShift { 0% { filter: hue-rotate(0deg); } 100% { filter: hue-rotate(3600deg); } }
                                
//                                 /* Box Background Animation */
//                                 @keyframes bgBoxShift { to { background-position: 200% center; } }
                                
//                                 /* Floating and Pulsing Animation */
//                                 @keyframes floatPulse { 
//                                     0%, 100% { transform: translateY(0px) scale(1); box-shadow: 0 10px 25px rgba(0,0,0,0.9), 0 0 25px rgba(255, 115, 0, 0.6); } 
//                                     50% { transform: translateY(-8px) scale(1.03); box-shadow: 0 15px 35px rgba(0,0,0,1), 0 0 40px rgba(122, 0, 255, 0.8); } 
//                                 }
//                             </style>
//                         `;
                        
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important; background-color: rgba(0, 0, 0, 0.70) !important; color: #ffffff !important; padding: 1vh 2vw !important; font-family: 'Segoe UI', Arial, sans-serif !important; font-size: 4vmin !important; font-weight: bold !important; text-align: center !important; border-top: 0.3vmin solid #e50914 !important; border-bottom: 0.3vmin solid #e50914 !important; width: 100vw !important; height: auto !important; max-height: none !important; overflow: visible !important; box-sizing: border-box !important; display: flex !important; flex-direction: column !important; justify-content: flex-start !important; align-items: center !important; pointer-events: none !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, MATCH_ICON, CENTER_POWER_TEXT); 
//     } catch (e) {}
// }

// async function injectRandomPicOverlay(page) {
//     if (!page || !ENABLE_PIC_OVERLAY || picSequenceData.length === 0) return;
//     try {
//         await page.evaluate((picArray) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-random-pic')) {
//                         const overlay = document.createElement('img'); overlay.id = 'sport4u-random-pic';
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; object-fit: contain !important; z-index: 2147483647 !important; pointer-events: none !important; display: none !important; background-color: transparent !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
                        
//                         function triggerRandomShow() {
//                             if (!document.getElementById('sport4u-random-pic')) return; 
//                             const nextShowDelay = Math.floor(Math.random() * (15000 - 5000 + 1)) + 5000;
//                             setTimeout(() => {
//                                 const img = document.getElementById('sport4u-random-pic');
//                                 if (img) {
//                                     img.style.setProperty('display', 'block', 'important');
//                                     let currentSeqIndex = 0; 
//                                     img.src = picArray[currentSeqIndex].src; 
                                    
//                                     function showNext() {
//                                         currentSeqIndex++;
//                                         if(currentSeqIndex >= picArray.length) { 
//                                             img.style.setProperty('display', 'none', 'important'); 
//                                             triggerRandomShow(); 
//                                         } else { 
//                                             img.src = picArray[currentSeqIndex].src; 
//                                             setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                         }
//                                     }
//                                     setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                 }
//                             }, nextShowDelay);
//                         }
//                         triggerRandomShow();
//                     }
//                 } catch(e) {}
//             }, 2000); 
//         }, picSequenceData);
//     } catch (e) {}
// }

// async function injectVideoOverlay(page) {
//     if (!page || !videoOverlayBase64 || VIDEO_OVERLAY_MODE === 'OFF') return;
//     try {
//         await page.evaluate((base64Video, mode, position, showSecs, hideSecs) => {
//             let videoState = 'waiting'; 
//             let secondsCounter = 0;
//             setInterval(() => {
//                 try {
//                     let vid = document.getElementById('sport4u-video-overlay');
//                     if (!vid) {
//                         vid = document.createElement('video');
//                         vid.id = 'sport4u-video-overlay'; vid.src = base64Video; vid.muted = true; vid.playsInline = true; vid.loop = true;
                        
//                         // Smart Positioning System
//                         let posCss = '';
//                         if (position === 'Top Left') posCss = 'top: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Top Right') posCss = 'top: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Top Center') posCss = 'top: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
//                         else if (position === 'Middle Center') posCss = 'top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;';
//                         else if (position === 'Bottom Left') posCss = 'bottom: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Bottom Right') posCss = 'bottom: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Bottom Center') posCss = 'bottom: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
                        
//                         vid.style.cssText = `position: fixed !important; width: 25vw !important; z-index: 2147483648 !important; pointer-events: none !important; background-color: transparent !important; transition: opacity 1s ease-in-out !important; border-radius: 12px !important; box-shadow: 0px 10px 30px rgba(0,0,0,0.8) !important; opacity: 0 !important; ${posCss}`;
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(vid);
                        
//                         if (mode.includes('Always ON')) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.play().catch(()=>{}); 
//                         }
//                         videoState = 'waiting'; secondsCounter = 0;
//                     }
//                     if (mode.includes('Always ON')) { if (vid.paused) vid.play().catch(()=>{}); return; }
                    
//                     if (videoState === 'waiting') {
//                         secondsCounter++;
//                         if (secondsCounter >= hideSecs) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.currentTime = 0; 
//                             vid.play().catch(()=>{}); 
//                             videoState = 'playing'; 
//                             secondsCounter = 0; 
//                         }
//                     } else if (videoState === 'playing') {
//                         secondsCounter++;
//                         if (secondsCounter >= showSecs) { 
//                             vid.style.setProperty('opacity', '0', 'important'); 
//                             vid.pause(); 
//                             videoState = 'waiting'; 
//                             secondsCounter = 0; 
//                         }
//                     }
//                 } catch(e) {}
//             }, 1000); 
// }, videoOverlayBase64, VIDEO_OVERLAY_MODE, VIDEO_OVERLAY_POSITION, VIDEO_SHOW_TIME, VIDEO_HIDE_TIME);
//     } catch (e) {}
// }

// async function injectScoreboardOverlay(page) {
//     if (!page || SCOREBOARD_MATCHES === 'OFF' || SCOREBOARD_MATCHES.trim() === '') return;
//     try {
//         await page.evaluate((matchesStr, teamDB) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-scoreboard-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-scoreboard-overlay';
                        
//                         // Bottom 30% Fixed Container
//                         container.style.cssText = `position: fixed !important; bottom: 0 !important; left: 0 !important; width: 100vw !important; height: 35vh !important; pointer-events: none !important; z-index: 2147483648 !important; background: rgba(0, 0, 0, 0.75) !important; padding: 1.5vh 2vw !important; box-sizing: border-box !important; border-top: 2px solid #e50914 !important; display: flex !important; flex-direction: column !important; flex-wrap: wrap !important; align-content: flex-start !important; gap: 0.5vh 3vw !important;`;

//                         // Pura text pehle '|' se todain taake Leagues alag ho jayein
//                         let leagueGroups = matchesStr.split('|').map(g => g.trim()).filter(g => g.length > 0);

//                         leagueGroups.forEach((group) => {
//                             // Har group ko '=' se todain taake League Name aur Matches alag hon
//                             let parts = group.split('=');
//                             let leagueName = parts.length > 1 ? parts[0].trim() : '';
//                             let matchData = parts.length > 1 ? parts[1].trim() : parts[0].trim();

//                             // 🏆 Agar League ka naam hai, toh pehle uska title render karein
//                             if (leagueName) {
//                                 const headerRow = document.createElement('div');
//                                 headerRow.style.cssText = `width: max-content; color: #ffcc00; font-size: 3vmin; font-weight: 900; font-family: 'Segoe UI', Arial, sans-serif; text-transform: uppercase; letter-spacing: 1px; margin-top: 1vh; margin-bottom: 0.5vh; text-shadow: 1px 1px 2px rgba(0,0,0,0.8); border-bottom: 1px solid rgba(255, 204, 0, 0.5); padding-bottom: 0.2vh;`;
//                                 headerRow.innerText = leagueName;
//                                 container.appendChild(headerRow);
//                             }

//                             // Ab Matches ko '&' se todain aur render karein
//                             let matches = matchData.split('&').map(m => m.trim()).filter(m => m.length > 0);
                            
//                             matches.forEach((matchStr) => {
//                                 let teamParts = matchStr.split(',').map(p => p.trim());
//                                 let t1Id = teamParts[0]; 
//                                 let t2Id = teamParts[1];

//                                 let defaultImg = 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg';
                                
//                                 // 🟢 NAYA FIX: ID aur Name dono se search karne ki logic
//                                 const getTeam = (query) => {
//                                     if (teamDB[query]) return teamDB[query]; // Agar number (ID) hai toh direct match
//                                     let lowerQuery = query.toLowerCase();
//                                     for (let key in teamDB) {
//                                         if (teamDB[key].name.toLowerCase() === lowerQuery) {
//                                             return teamDB[key]; // Agar naam likha hai toh db se match
//                                         }
//                                     }
//                                     return { name: query, flag: defaultImg }; // Agar DB mein nahi hai toh wahi naam dikhao (bina 'Team' word ke)
//                                 };

//                                 let t1 = getTeam(t1Id);
//                                 let t2 = getTeam(t2Id);

//                                 const row = document.createElement('div');
//                                 row.style.cssText = `display: flex; justify-content: space-between; align-items: center; background: rgba(230, 235, 230, 0.95); border-radius: 4px; padding: 0.5vh 1.5vw; box-shadow: 0 2px 4px rgba(0,0,0,0.5); width: max-content; min-width: 32vw; max-height: 4vh; overflow: hidden; margin-bottom: 0.5vh;`;

//                                 row.innerHTML = `
//                                     <div style="display: flex; align-items: center; justify-content: flex-end; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         ${t1.name} 
//                                         <img src="${t1.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-left: 1vw;">
//                                     </div>
//                                     <div style="padding: 0 1.5vw; font-size: 3vmin; font-weight: 900; color: #333; font-family: 'Courier New', monospace;">
//                                         -
//                                     </div>
//                                     <div style="display: flex; align-items: center; justify-content: flex-start; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         <img src="${t2.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-right: 1vw;"> 
//                                         ${t2.name}
//                                     </div>
//                                 `;
//                                 container.appendChild(row);
//                             });
//                         });

//                         let target = document.body || document.documentElement;
//                         if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 2000);
//         }, SCOREBOARD_MATCHES, TEAM_DB);
//     } catch(e) {}
// }

// async function applyAllOverlays(page) {
//     if(!page) return;
//     await injectBlackOverlay(page);
//     await injectOfficialWatermark(page);
//     await injectRandomPicOverlay(page);
//     await injectVideoOverlay(page);
//     await injectScoreboardOverlay(page); // SCOREBOARD ACTIVATED
// }

// // =========================================================================================
// // 🛡️ NETWORK BLOCKER & FIREWALL
// // =========================================================================================
// async function setupNetworkAdBlocker(p) {
//     if (!p) return;
//     try {
//         await p.setRequestInterception(true);
//         p.on('request', (request) => {
//             const url = request.url().toLowerCase();
//             const type = request.resourceType();

//             if (request.isNavigationRequest() && request.frame() === p.mainFrame()) {
//                 const targetUrl = request.url().toLowerCase();
//                 const adKeywords = ['popads', 'exoclick', 'adsterra', 'onclickads', 'jerkmate', 'adrevenue', 'fanduel', 'bet', 'casino'];
//                 if (adKeywords.some(keyword => targetUrl.includes(keyword))) {
//                     request.abort().catch(()=>{});
//                     return;
//                 }
//             }

//             if (url.includes('popads') || url.includes('exoclick') || url.includes('adsterra') || url.includes('onclickads') || url.includes('jerkmate') || url.includes('adrevenue') || url.includes('fanduel') || url.includes('doubleclick') || (type === 'script' && (url.includes('analytics') || url.includes('tracking') || url.includes('ad-delivery') || url.includes('pop') || url.includes('zone')))) {
//                 request.abort().catch(()=>{});
//             } else {
//                 request.continue().catch(()=>{});
//             }
//         });
//     } catch (e) {}
// }

// async function applyPreloadFirewall(p) {
//     if (!p) return;
//     try {
//         await p.evaluateOnNewDocument(() => {
//             const originalAttachShadow = Element.prototype.attachShadow;
//             Element.prototype.attachShadow = function(init) {
//                 if (init && init.mode === 'closed') init.mode = 'open'; 
//                 const shadowRoot = originalAttachShadow.call(this, init);
//                 const observer = new MutationObserver(() => {
//                     const adElements = shadowRoot.querySelectorAll('in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"], [src*="adexchangerapid"]');
//                     if (adElements.length > 0) { this.remove(); }
//                 });
//                 observer.observe(shadowRoot, { childList: true, subtree: true });
//                 return shadowRoot;
//             };
//             Element.prototype.attachShadow.toString = function() { return "function attachShadow() { [native code] }"; };
//             window.alert = function() {}; window.confirm = function() { return true; }; window.prompt = function() { return null; }; window.open = function() { return null; };
//             Object.defineProperty(window, 'onbeforeunload', { configurable: true, get: function() { return null; }, set: function() { return null; } });
//             document.addEventListener('click', (e) => {
//                 const target = e.target;
//                 if (target && (target.tagName === 'A' || target.closest('a'))) {
//                     const link = target.tagName === 'A' ? target : target.closest('a');
//                     if (link.href && !link.href.includes(window.location.hostname) && !link.href.includes('javascript')) {
//                         e.preventDefault(); e.stopPropagation(); return false;
//                     }
//                 }
//             }, true);

//             const style = document.createElement('style');
//             // FIX 1: Pichli baar wali opacity: 0 hata di taake video fullscreen ho sake
//             style.textContent = `html, body { background-color: #000000 !important; overflow: hidden !important; } in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"] { display: none !important; opacity: 0 !important; pointer-events: none !important; }`;
//             document.documentElement.appendChild(style);

//             // FIX 2: Naya URL khulte hi puri website ke upar Instant Black Shield laga di
//             if (window.self === window.top) {
//                 const observer = new MutationObserver(() => {
//                     if (document.body && !document.getElementById('instant-black-shield')) {
//                         const shield = document.createElement('div');
//                         shield.id = 'instant-black-shield';
//                         shield.style.cssText = 'position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; background-color: #000000 !important; z-index: 2147483646 !important;';
//                         document.documentElement.appendChild(shield);
//                         observer.disconnect();
//                     }
//                 });
//                 observer.observe(document.documentElement, { childList: true, subtree: true });
//             }
//         });
//     } catch (e) {}
// }

// // =========================================================================================
// // 🛡️ UI OVERLAYS
// // =========================================================================================
// async function showLoadingUI(page, title, sub) {
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return; // 🛑 Empty URL par Reconnecting/Loading spinners block kar do
//     try {
//         await page.evaluate((t, s) => {
//             if (window.self !== window.top) return;
//             let overlay = document.getElementById('smart-stream-overlay');
//             if (overlay) {
//                 const titleEl = overlay.querySelector('.stream-title');
//                 const subEl = overlay.querySelector('.stream-sub');
//                 if (titleEl) titleEl.innerHTML = t;
//                 if (subEl) subEl.innerHTML = s;
//                 overlay.style.setProperty('display', 'flex', 'important');
//                 overlay.style.setProperty('opacity', '1', 'important');
//                 overlay.style.setProperty('z-index', '2147483647', 'important');
//             } else {
//                 overlay = document.createElement('div');
//                 overlay.id = 'smart-stream-overlay';
//                 overlay.innerHTML = `
//                     <style>
//                         #smart-stream-overlay { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; background: #000000 !important; z-index: 2147483647 !important; display: flex !important; flex-direction: column !important; justify-content: center !important; align-items: center !important; color: #ffffff !important; font-family: -apple-system, BlinkMacSystemFont, sans-serif !important; pointer-events: all !important; }
//                         .stream-spinner { width: 80px; height: 80px; border: 6px solid rgba(255, 255, 255, 0.1); border-top: 6px solid #e50914; border-radius: 50%; animation: spin-overlay 1s linear infinite; margin-bottom: 25px; box-shadow: 0 0 25px rgba(229, 9, 20, 0.4); }
//                         .progress-container { width: 300px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 10px; margin-bottom: 30px; overflow: hidden; position: relative; }
//                         .progress-bar-fill { width: 100%; height: 100%; background: linear-gradient(90deg, #e50914, #ff4d4d); position: absolute; left: -100%; animation: shift-progress 2s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
//                         @keyframes spin-overlay { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
//                         @keyframes shift-progress { 0% { left: -100%; } 50% { left: 0; } 100% { left: 100%; } }
//                         .stream-title { font-size: 36px !important; font-weight: 800 !important; letter-spacing: 3px !important; margin-bottom: 15px !important; text-transform: uppercase !important; text-shadow: 0px 4px 10px rgba(0,0,0,0.8) !important; }
//                         .stream-sub { font-size: 20px !important; color: #cccccc !important; text-align: center !important; line-height: 1.6 !important; }
//                     </style>
//                     <div class="stream-spinner"></div>
//                     <div class="progress-container"><div class="progress-bar-fill"></div></div>
//                     <div class="stream-title">${t}</div>
//                     <div class="stream-sub">${s}</div>
//                 `;
//                 document.documentElement.appendChild(overlay);
//             }
//         }, title, sub);
//     } catch (e) {}
// }

// async function hideLoadingUI(page) {
//     try {
//         await page.evaluate(() => {
//             // FIX 3: Jab video ready ho jaye, toh Spinner aur Black Shield dono ko aik sath hata do
//             const overlays = document.querySelectorAll('#smart-stream-overlay, #instant-black-shield');
//             overlays.forEach(overlay => overlay.remove());
//         });
//     } catch (e) {}
// }

// function setupOBSConfig() {
//     const obsDir = path.join(os.homedir(), '.config', 'obs-studio');
//     const profilesDir = path.join(obsDir, 'basic', 'profiles', 'Untitled');
//     const scenesDir = path.join(obsDir, 'basic', 'scenes');

//     fs.mkdirSync(profilesDir, { recursive: true }); fs.mkdirSync(scenesDir, { recursive: true });

//     fs.writeFileSync(path.join(obsDir, 'global.ini'), `[General]\nLicenseAccepted=true\n[BasicWindow]\nShowAutoConfig=false\nWarned=true\n[OBSWebSocket]\nServerEnabled=true\nServerPort=4455\nServerPassword=secret\n`);
    
//     fs.writeFileSync(path.join(profilesDir, 'basic.ini'), `[General]
// Name=Untitled
// [Video]
// BaseCX=${RES_W}
// BaseCY=${RES_H}
// OutputCX=${RES_W}
// OutputCY=${RES_H}
// FPSCommon=30
// [Output]
// Mode=Advanced
// [AdvOut]
// TrackIndex=1
// RecType=Standard
// Encoder=obs_x264
// [obs_x264]
// bitrate=${BITRATE}
// keyint_sec=2
// preset=ultrafast
// profile=main
// tune=zerolatency
// `);

//     let rtmpServer = ""; let streamKey = "";
//     if (YT_KEY && YT_KEY.trim() !== '') {
//         rtmpServer = "rtmp://a.rtmp.youtube.com/live2/"; streamKey = YT_KEY.trim();
//         console.log(`[🚀] TARGET PLATFORM: YOUTUBE`);
//     } else if (FB_KEY && FB_KEY.trim() !== '') {
//         rtmpServer = "rtmps://live-api-s.facebook.com:443/rtmp/"; streamKey = FB_KEY.trim(); 
//         console.log(`[🚀] TARGET PLATFORM: FACEBOOK`);
//     } else {
//         console.log(`[❌] ERROR: Kam az kam ek Stream Key (YouTube ya Facebook) daalna zaroori hai!`);
//         process.exit(1);
//     }

//     const serviceJson = { "settings": { "server": rtmpServer, "key": streamKey }, "type": "rtmp_custom" };
//     fs.writeFileSync(path.join(profilesDir, 'service.json'), JSON.stringify(serviceJson, null, 2));

//     const sceneJson = {
//         "current_scene": "WaitingScene", "current_program_scene": "WaitingScene", "name": "Untitled",
//         "scene_order": [{"name": "WaitingScene"}, {"name": "MainScene"}],
//         "sources": [
//             { "id": "xshm_input", "name": "Screen", "settings": { "show_cursor": false } },
//             { "id": "pulse_output_capture", "name": "Audio", "settings": {} },
//             { "id": "scene", "name": "MainScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true}, {"name": "Audio", "id": 2, "visible": true} ] } },
//             { "id": "scene", "name": "WaitingScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true} ] } }
//         ]
//     };
//     fs.writeFileSync(path.join(scenesDir, 'Untitled.json'), JSON.stringify(sceneJson, null, 2));
// }

// async function forcePlayerFullscreen(p) {
//     if (!p) return;
//     try {
//         await p.evaluate(() => {
//             document.documentElement.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('overflow', 'hidden', 'important');
//             document.documentElement.style.setProperty('overflow', 'hidden', 'important');

//             let iframes = Array.from(document.querySelectorAll('iframe'));
//             let mainIframe = null; let maxScore = -1;
//             iframes.forEach(ifr => {
//                 let w = ifr.clientWidth; let h = ifr.clientHeight; let area = w * h;
//                 if (area < 5000) return; let score = area;
//                 if (ifr.hasAttribute('allowfullscreen') || ifr.hasAttribute('webkitallowfullscreen')) score += 10000000;
//                 if (h > w) score = -1;
//                 if (score > maxScore) { maxScore = score; mainIframe = ifr; }
//             });

//             if (mainIframe) {
//                 iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                 mainIframe.style.setProperty('position', 'fixed', 'important');
//                 mainIframe.style.setProperty('top', '0px', 'important');
//                 mainIframe.style.setProperty('left', '0px', 'important');
//                 mainIframe.style.setProperty('width', '100vw', 'important');
//                 mainIframe.style.setProperty('height', '100vh', 'important');
//                 mainIframe.style.setProperty('z-index', '2147483645', 'important'); 
//                 mainIframe.style.setProperty('background-color', 'black', 'important');
//                 mainIframe.style.setProperty('border', 'none', 'important');
//                 mainIframe.style.setProperty('opacity', '1', 'important');
//                 mainIframe.style.setProperty('display', 'block', 'important');
//                 mainIframe.style.setProperty('visibility', 'visible', 'important');
//             }

//             const junkClasses = '.chat, #chat, header, footer, .sidebar, .banner, .ads, [class*="overlay"]:not(#smart-stream-overlay):not(#stream-recovery-overlay):not(#sport4u-watermark):not(#sport4u-black-overlay):not(#sport4u-random-pic):not(#sport4u-video-overlay)';
//             document.querySelectorAll(junkClasses).forEach(el => { try { el.remove(); } catch(e){ el.style.setProperty('display', 'none', 'important'); } });
//         });
//     } catch(e) {}
// }

// async function waitForActiveVisualReady(p) {
//     // 🟢 Agar black screen hai toh video dhundhne ka 20s wait bypass kar do
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return true; 
    
//     if (!p) return false;
//     let readyCount = 0;
//     for (let i = 0; i < 40; i++) { // Max 20 seconds
//         try {
//             const framePromises = p.frames().map(async (frame) => {
//                 if (frame.isDetached()) return false;
//                 try {
//                     return await frame.evaluate(() => {
//                         const v = document.querySelector('video:not(#sport4u-video-overlay)');
//                         return (v && !v.paused && v.currentTime > 0);
//                     });
//                 } catch(err) { return false; }
//             });
            
//             const results = await Promise.all(framePromises);
//             const isReady = results.some(r => r === true);
            
//             if (isReady) readyCount++; else readyCount = 0;
//             if (readyCount >= 3) return true; // 3 baar tasalli karega
//         } catch(e) {}
//         await new Promise(r => setTimeout(r, 500));
//     }
//     return false;
// }

// async function triggerSmartUnmute(p) {
//     for (const frame of p.frames()) {
//         try {
//             if (frame.isDetached()) continue;
//             await frame.evaluate(() => {
//                 const potentialElements = Array.from(document.querySelectorAll('button, div, span, a, i'));
//                 potentialElements.forEach(el => {
//                     const text = (el.innerText || el.textContent || '').trim().toUpperCase();
//                     const onClickStr = (el.getAttribute('onclick') || '').toLowerCase();
//                     const matchesText = text.includes('UNMUTE') || text.includes('MUTE ME') || text.includes('STREAM UNMUTE') || text.includes('AUDIO');
//                     const matchesJS = onClickStr.includes('unmute') || onClickStr.includes('volume') || onClickStr.includes('audio');
//                     if (matchesText || matchesJS) {
//                         const rect = el.getBoundingClientRect();
//                         const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';
//                         if (isVisible) { try { el.click(); } catch(e) {} try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } catch(e) {} }
//                     }
//                 });
//                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(media => { if (media.muted) { media.muted = false; media.volume = 1.0; } });
//             }).catch(() => {});
//         } catch (e) {}
//     }
// }

// async function initializeVideo(p, startMuted) {
//     if (!p) return;
    
//     // 🔴 FIX 1: Agar YAML mein audio OFF hai, toh stream ko permanently mute kar do
//     if (!ENABLE_STREAM_AUDIO) startMuted = true;
    
//     try {
//         if (SERVER_SELECTION !== 'None') {
//             console.log(`[*] Clicking specific Server: ${SERVER_SELECTION}`);
//             let serverClicked = false; let serverAttempts = 0;
//             while (!serverClicked && serverAttempts < 10) { 
//                 serverAttempts++;
//                 try {
//                     const clickSuccess = await p.evaluate((serverName) => {
//                         const buttons = Array.from(document.querySelectorAll('button'));
//                         const targetBtn = buttons.find(b => b.innerText && b.innerText.trim().includes(serverName));
//                         if (targetBtn) { targetBtn.click(); return true; }
//                         return false;
//                     }, SERVER_SELECTION);
//                     if (clickSuccess) { serverClicked = true; await new Promise(r => setTimeout(r, 2000)); await p.bringToFront(); } 
//                     else await new Promise(r => setTimeout(r, 2000));
//                 } catch (err) { await new Promise(r => setTimeout(r, 2000)); }
//             }
//         }

//         console.log('[*] Checking if Video is Autoplaying or Needs a Play Button...');
//         let isVideoPlaying = false; let attempts = 0;

//         while (!isVideoPlaying && attempts < 15) {
//             for (const frame of p.frames()) {
//                 try {
//                     if (frame.isDetached()) continue;
//                     const autoPlayed = await frame.evaluate(() => {
//                         let playing = false;
//                         document.querySelectorAll('video:not(#sport4u-video-overlay)').forEach(v => { 
//                             if (v.clientWidth > 50) { 
//                                 // 🟢 KING1 FIX: Force Unmute & Play aggressive check
//                                 if (v.paused) {
//                                     v.muted = false;
//                                     v.volume = 1.0;
//                                     v.play().catch(()=>{}); 
//                                 }
//                                 if (!v.paused && v.currentTime > 0) {
//                                     v.muted = false; 
//                                     v.volume = 1.0; 
//                                     playing = true; 
//                                 }
//                             } 
//                         });
//                         return playing;
//                     });
//                     if (autoPlayed) { isVideoPlaying = true; break; }

//                     const playBtn = await frame.$('.jw-icon-display[aria-label="Play"], button[data-plyr="play"], .vjs-big-play-button, [class*="unmute"], .fp-play, .play-wrapper, #play-btn'); // Added generic classes
//                     if (playBtn) {
//                         const isVisible = await frame.evaluate(el => { const style = window.getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'; }, playBtn);
//                         if (isVisible) { await frame.evaluate(el => el.click(), playBtn); await new Promise(r => setTimeout(r, 3000)); isVideoPlaying = true; break; }
//                     }
//                 } catch (err) {}
//             }
//             if (!isVideoPlaying) await new Promise(r => setTimeout(r, 2000));
//             attempts++;
//         }

//         console.log('[*] Scanning for Exact Real Video Player...');
//         let targetFrame = null;
//         for (const frame of p.frames()) {
//             try { const isRealLiveStream = await frame.evaluate(() => { const vid = document.querySelector('video:not(#sport4u-video-overlay)'); return vid && vid.clientWidth > 50 && vid.clientHeight > 50; }); if (isRealLiveStream) { targetFrame = frame; break; } } catch (e) { }
//         }

//         await forcePlayerFullscreen(p);

//         await p.evaluate(() => {
//             setInterval(() => {
//                 try {
//                     let iframes = Array.from(document.querySelectorAll('iframe'));
//                     let mainIframe = iframes.find(ifr => ifr.style.width === '100vw' && ifr.style.height === '100vh');
//                     if (mainIframe) {
//                         iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                     }
//                 } catch (err) {}
//             }, 500); 
//         }).catch(() => {});

//         if(targetFrame) {
//             await targetFrame.evaluate((muteVideo) => {
//                 window.isStreamMuted = muteVideo; 
//                 setInterval(() => {
//                     try {
//                         const style = document.createElement('style');
//                         style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//                         document.head.appendChild(style);

//                         const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         let realVideo = null;

//                         mediaElements.forEach(media => { media.muted = window.isStreamMuted; media.volume = window.isStreamMuted ? 0.0 : 1.0; });
//                         if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//                         for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//                         if (!realVideo && videos.length > 0) realVideo = videos[0];

//                         if (realVideo) { 
//                             let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//                             playerWrap.style.setProperty('position', 'fixed', 'important');
//                             playerWrap.style.setProperty('top', '0px', 'important');
//                             playerWrap.style.setProperty('left', '0px', 'important');
//                             playerWrap.style.setProperty('width', '100vw', 'important');
//                             playerWrap.style.setProperty('height', '100vh', 'important');
//                             playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//                             playerWrap.style.setProperty('background-color', 'black', 'important');
//                             playerWrap.style.setProperty('opacity', '1', 'important');
//                             playerWrap.style.setProperty('visibility', 'visible', 'important');
//                             playerWrap.style.setProperty('display', 'block', 'important');
//                             if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//                             realVideo.style.setProperty('object-fit', 'contain', 'important');
//                         }
//                     } catch(err) {}
//                 }, 500); 
//             }, startMuted).catch(() => {});
//         }

//     } catch (e) { }

//     // FIX: Smart Unmute tab hi chalega jab YAML mein Audio ON ho
//     if (!startMuted && ENABLE_STREAM_AUDIO) { await triggerSmartUnmute(p); await new Promise(r => setTimeout(r, 1000)); }
    
//     // INJECT ALL OVERLAYS NOW
//     await applyAllOverlays(p);
// }

// async function checkPageStatus(p) {
//     if (!p) return { status: 'DEAD' };
    
//     // 🟢 Agar empty URL hai toh isko hamesha HEALTHY declare karo taake Watchdog page ko refresh ya reload na kare
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) {
//         return { status: 'HEALTHY', currentTime: Date.now() / 1000, decodedFrames: 1000 };
//     }

//     try {
//         // Saare iframes ko ek sath check karne ki logic (Parallel Promises)
//         const framePromises = p.frames().map(async (frame) => {
//             if (frame.isDetached()) return null;
//             try {
//                 return await Promise.race([
//                     frame.evaluate(() => {
//                         const bodyText = document.body ? document.body.innerText.toLowerCase() : "";
//                         if (bodyText.includes("stream error") || bodyText.includes("stream unavailable") || bodyText.includes("404") || bodyText.includes("domain is blocked") || bodyText.includes("error: forbidden")) {
//                             return { status: 'CRITICAL_ERROR' };
//                         }
                        
//                         // Video dhundne ki ninja technique
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         for (let v of videos) {
//                             if (v.clientWidth > 10 || !v.paused) {
//                                 let frames = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : (v.webkitDecodedFrameCount || 0);
//                                 return { status: 'HEALTHY', currentTime: v.currentTime, decodedFrames: frames };
//                             }
//                         }
//                         return null;
//                     }),
//                     new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 2000))
//                 ]);
//             } catch (err) { return null; }
//         });

//         const results = await Promise.all(framePromises);
        
//         // Agar kisi ek iframe mein bhi video mil gayi toh HEALTHY return kar do
//         for (let res of results) {
//             if (res && res.status === 'CRITICAL_ERROR') return res;
//             if (res && res.status === 'HEALTHY') return res;
//         }
        
//         return { status: 'LOADING_OR_DEAD' }; 
//     } catch (e) { return { status: 'DEAD' }; }
// }
// // =========================================================================================
// // 🔄 SINGLE-SYSTEM WATCHDOG
// // =========================================================================================
// async function startWatchdog() {
//     let lastTime = -1; 
//     let lastDecodedFrames = -1; 
//     let frozenTimestamp = Date.now();
//     let ticks = 0; let setupTime = Date.now(); 
//     let isWarmup = true; const WARMUP_MS = 15000; 
//     let strikes = 0; 
//     let streamStartTime = Date.now();

//     while (true) {
//         if (!browser || !browser.isConnected()) {
//             console.log('\n[🚨] BROWSER DISCONNECTED -> RESTARTING SYSTEM');
//             return; 
//         }

//         let currentUrlStr = urlList[currentUrlIndex].url;
//         let activeStatus = await checkPageStatus(page);

//         if (phaseEndTime && Date.now() >= phaseEndTime) {
//             if (currentPhaseIndex + 1 < phases.length) {
//                 console.log(`\n[⏰] PHASE TIME UP! Switching to Next Phase...`);
//                 currentPhaseIndex++; urlList = phases[currentPhaseIndex].urls; currentUrlIndex = 0;
//                 currentUrlStr = urlList[currentUrlIndex].url;
//                 phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//                 activeStatus.status = 'PHASE_CHANGE'; 
//             } else { phaseEndTime = null; }
//         }

//         if (activeStatus.status === 'DEAD' || activeStatus.status === 'CRITICAL_ERROR' || activeStatus.status === 'LOADING_OR_DEAD') {
//             strikes++;
//             if (strikes < 5) {
//                 console.log(`[⚠️] WARNING: Stream reported ${activeStatus.status} (Strike ${strikes}/5). Verifying...`);
//                 await new Promise(r => setTimeout(r, 2000));
//                 continue; 
//             } else {
//                 activeStatus.status = 'DEAD'; 
//             }
//         } else {
//             strikes = 0; 
//         }

//         if (activeStatus.status === 'HEALTHY' && !isWarmup) {
//             let elapsedMs = Date.now() - streamStartTime;
//             let isExempted = NO_REFRESH_DOMAINS.some(domain => currentUrlStr.includes(domain));
//             if (elapsedMs > FORCE_REFRESH_MS && !isExempted) { activeStatus.status = 'FORCE_REFRESH'; }
//         }

//         if (activeStatus.status === 'HEALTHY') {
//             let isTimeStuck = (lastTime !== -1 && activeStatus.currentTime === lastTime && lastDecodedFrames === activeStatus.decodedFrames);
            
//             if (isTimeStuck) {
//                 // 🛡️ PATIENCE BOOST: 20 seconds tak buffer/freeze bardasht karega!
//                 if (Date.now() - frozenTimestamp > 20000) { activeStatus.status = 'FROZEN'; }
//             } else {
//                 lastTime = activeStatus.currentTime; 
//                 lastDecodedFrames = activeStatus.decodedFrames; 
//                 frozenTimestamp = Date.now();
                
//                 await hideLoadingUI(page); 
//                 for (const frame of page.frames()) {
//                     try { 
//                         if (!frame.isDetached()) { 
//                             frame.evaluate((audioOn) => { 
//                                 window.isStreamMuted = !audioOn; 
//                                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(m => { m.muted = !audioOn; m.volume = audioOn ? 1.0 : 0.0; }); 
//                             }, ENABLE_STREAM_AUDIO).catch(()=>{}); 
//                         } 
//                     } catch(e) {}
//                 }
//             }
//         }

//         ticks++;
//         if (ticks === 1 || ticks % 15 === 0) {
//             console.log(`\n==================================================`);
//             console.log(`[💓] STREAM HEARTBEAT: Status is ${activeStatus.status} | Time: ${activeStatus.currentTime !== undefined ? activeStatus.currentTime.toFixed(1) + 's' : 'N/A'} | Frames: ${activeStatus.decodedFrames !== undefined ? activeStatus.decodedFrames : 'N/A'}`);
//             console.log(`[▶️] CURRENTLY LIVE   : Server [${currentUrlIndex}] -> ${currentUrlStr}`);
//             console.log(`==================================================\n`);
//         }

//         if (activeStatus.status === 'FROZEN' || activeStatus.status === 'DEAD' || activeStatus.status === 'FORCE_REFRESH' || activeStatus.status === 'PHASE_CHANGE') {
            
//             strikes = 0; 
            
//             if (isWarmup && (Date.now() - setupTime < WARMUP_MS)) { 
//                 console.log(`[⏳] Ignoring ${activeStatus.status} because stream is in WARM-UP phase.`);
//                 await new Promise(r => setTimeout(r, 2000)); continue; 
//             }

//             console.log(`\n[!] ❌ WATCHDOG ACTION: ${activeStatus.status}. RELOADING PAGE...`);
//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch (e) {}

//             if (activeStatus.status !== 'PHASE_CHANGE' && activeStatus.status !== 'FORCE_REFRESH') {
//                 currentUrlIndex = (currentUrlIndex + 1) % urlList.length;
//             }
            
//             currentUrlStr = urlList[currentUrlIndex].url;

//             try { 
//                 await page.goto('about:blank'); 
//                 await showLoadingUI(page, "SWITCHING SERVER", "Connecting to a new stream...");
//             } catch(e) {}
            
//             try {
//                 await page.goto(currentUrlStr, { waitUntil: 'domcontentloaded', timeout: 60000 });
//                 await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
                
//                 await initializeVideo(page, false); 
                
//                 const activeVisualReady = await waitForActiveVisualReady(page);
//                 if (activeVisualReady) await hideLoadingUI(page);
//             } catch(e) { console.log(`[❌] Navigation Failed. Retrying next tick.`); }
            
//             setupTime = Date.now(); isWarmup = true; streamStartTime = Date.now(); 
//             lastTime = -1; lastDecodedFrames = -1; frozenTimestamp = Date.now();

//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {}
//         } 
//         await new Promise(r => setTimeout(r, 2000)); 
//     }
// }

// async function startDirectStreaming() {
//     console.log(`[*] Starting OBS Studio...`); setupOBSConfig();
//     obsProcess = spawn('obs', ['--startstreaming', '--minimize-to-tray']);
    
//     obsProcess.stdout.on('data', (data) => console.log(`[OBS]: ${data.toString().trim()}`));
//     obsProcess.stderr.on('data', (data) => {
//         const msg = data.toString().trim(); if (msg.includes('error') || msg.includes('fail')) console.log(`[OBS Error]: ${msg}`);
//     });

//     if (ENABLE_BACKGROUND_AUDIO) {
//         const bgAudiosInput = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100';
//         const audioConfigs = bgAudiosInput.split(',').map(a => a.trim()).filter(a => a.length > 0);
        
//         for (let config of audioConfigs) {
//             let parts = config.split('::');
//             let audioFile = parts[0].trim();
//             let rawVolume = parts.length > 1 ? parts[1].trim() : '100';
            
//             let tempPath = path.join(process.cwd(), audioFile);
//             if (fs.existsSync(tempPath)) {
//                 let volNumber = parseInt(rawVolume, 10); if (isNaN(volNumber)) volNumber = 100;
//                 let ffplayVolume = volNumber / 100;
//                 let aProc = spawn('ffplay', ['-nodisp', '-loop', '0', '-loglevel', 'warning', '-af', `volume=${ffplayVolume}`, tempPath]);
//                 audioProcesses.push(aProc);
//                 console.log(`[🎵] Playing Background Audio: ${audioFile} at ${volNumber}% volume`);
//             } else {
//                 console.log(`[❌] Background Audio NOT found: ${audioFile}`);
//             }
//         }
//     }

//     console.log('[*] Waiting for OBS to initialize...');
//     await new Promise(r => setTimeout(r, 6000));

//     let isObsConnected = false;
//     for (let attempt = 1; attempt <= 15; attempt++) {
//         try {
//             await Promise.race([obs.connect('ws://127.0.0.1:4455', 'secret'), new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 3000))]);
//             isObsConnected = true; console.log('[+] OBS Connected!'); break;
//         } catch (e) { await new Promise(r => setTimeout(r, 2000)); }
//     }

//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch(e){} }

// browserArgs = [
//         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
//         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
//         /* 🚨 REMOVED: '--disable-web-security' (This was triggering the fake block) */
//         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
//         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
//         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2',
//         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
//         // 🟢 KING1 FIX: Force Chrome to use the default ALSA audio device (PulseAudio)
//         '--alsa-output-device=default'
//     ];
//     if (PROXY_ENGINE.includes('Cloudflare')) browserArgs.push('--proxy-server=socks5://127.0.0.1:40000');

//     browser = await createBrowserInstance(browserArgs); 
//     page = (await browser.pages())[0];

//     browser.on('targetcreated', async (target) => { if (target.type() === 'page') { const newPage = await target.page(); setTimeout(async () => { if (newPage && newPage !== page) { try { await newPage.close(); } catch(e) {} } }, 500); } });

//     await setupNetworkAdBlocker(page);
//     await applyPreloadFirewall(page);
//     await page.bringToFront(); 

//     try { await page.goto(urlList[currentUrlIndex].url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) {}
//     await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
//     await initializeVideo(page, false); 
    
//     const activeVisualReady = await waitForActiveVisualReady(page);
//     if (activeVisualReady) await hideLoadingUI(page); 
    
//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {} }

//     console.log(`\n[🎥] INITIAL CAPTURE STATUS: Ready to Broadcast`);
//     phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//     await startWatchdog();
// }

// async function mainLoop() {
//     await loadAllPictures(); // 🖼️ Pehle images net se download kar lo aur memory mein save kar lo
//     while (true) {
//         try { await startDirectStreaming(); } 
//         catch (error) {
//             console.error('\n[🚨] FATAL ENGINE ERROR:', error.message);
//             await cleanup();
//             await new Promise(r => setTimeout(r, 3000));
//         }
//     }
// }

// async function cleanup() {
//     try { await obs.disconnect(); } catch (e) { } 
//     if (browser) { try { await browser.close(); } catch(e) { } browser = null; }
//     if (obsProcess) { try { obsProcess.kill('SIGKILL'); } catch(e) { } obsProcess = null; }
//     if (audioProcesses && audioProcesses.length > 0) { audioProcesses.forEach(ap => { try { ap.kill('SIGKILL'); } catch(e) {} }); audioProcesses = []; }
//     try { execSync('pkill -9 obs || true', { stdio: 'ignore' }); execSync('pkill -9 chrome || true', { stdio: 'ignore' }); execSync('pkill -9 puppeteer || true', { stdio: 'ignore' }); execSync('pkill -9 ffplay || true', { stdio: 'ignore' }); } catch (e) { }
// }

// process.on('SIGINT', async () => { await cleanup(); process.exit(0); });

// const exactDurationMs = parseDurationToMs(process.env.CUSTOM_DURATION || 'None');
// if (exactDurationMs) { setTimeout(async () => { await cleanup(); process.exit(0); }, exactDurationMs); } 
// else {
//     // 🔄 SMART HANDOFF SYSTEM: Naya runner jaldi trigger hoga taake usko setup ka poora time mile
//     setTimeout(() => {
//         try {
//             const targetUrls = process.env.TARGET_URLS || 'https://sport4u.online'; 
//             const quality = process.env.STREAM_QUALITY || '110KBps (Balanced 480p)'; 
//             const server = process.env.SERVER_SELECTION || 'None';
//             const format = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
//             const blackOverlayStatus = process.env.ENABLE_BLACK_OVERLAY || 'OFF'; 
//             const blackOverlayOpacity = process.env.BLACK_OVERLAY_OPACITY || '100';
//             const streamAudioStatus = process.env.ENABLE_STREAM_AUDIO || 'ON';
//             const bgAudioStatus = process.env.ENABLE_BACKGROUND_AUDIO || 'ON'; 
//             const bgAudiosInputStatus = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100'; 
//             const picOverlayStatus = process.env.ENABLE_PIC_OVERLAY || 'OFF'; 
//             const textOverlayStatus = process.env.ENABLE_TEXT_OVERLAY || 'ON';
//             const videoOverlayStatus = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
//             const watermarkIconStatus = process.env.WATERMARK_ICON || 'Football ⚽';
//             const videoPositionStatus = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
//             const videoShowStatus = process.env.VIDEO_SHOW_TIME || '10';
//             const videoHideStatus = process.env.VIDEO_HIDE_TIME || '5';
//             const scoreboardMatchesStatus = process.env.SCOREBOARD_MATCHES || 'OFF';
            
//             console.log("[⏳] SMART HANDOFF: Triggering new GitHub Workflow in background...");
//             const cmd = `gh workflow run main.yml -f target_urls="${targetUrls}" -f youtube_stream_key="${YT_KEY}" -f facebook_stream_key="${FB_KEY}" -f stream_format="${format}" -f stream_quality="${quality}" -f server_selection="${server}" -f proxy_engine="${PROXY_ENGINE}" -f enable_black_overlay="${blackOverlayStatus}" -f black_overlay_opacity="${blackOverlayOpacity}" -f enable_stream_audio="${streamAudioStatus}" -f enable_background_audio="${bgAudioStatus}" -f enable_pic_overlay="${picOverlayStatus}" -f pic_urls="${PIC_URLS_INPUT}" -f enable_text_overlay="${textOverlayStatus}" -f watermark_icon="${watermarkIconStatus}" -f center_power_text="${CENTER_POWER_TEXT}" -f enable_video_overlay="${videoOverlayStatus}" -f video_overlay_position="${videoPositionStatus}" -f video_show_time="${videoShowStatus}" -f video_hide_time="${videoHideStatus}" -f background_audios="${bgAudiosInputStatus}" -f scoreboard_matches="${scoreboardMatchesStatus}" -f custom_duration="None"`;
//             execSync(cmd, { stdio: 'inherit' });
            
//             // 8 Minutes (480000ms) overlap time for new runner setup and OBS takeover
//             setTimeout(async () => { 
//                 console.log("[🔄] Handoff Time! Stopping old stream to let the new runner take over instantly.");
//                 await cleanup(); 
//                 process.exit(0); 
//             }, 480000); 
//         } catch (err) { }
//     }, 21000000); // Trigger at 5 hours 50 minutes (21000000ms)
// }

// mainLoop();
























































































































// ============ alhamdullah alhamdullah alhamdullah ==========================
// ================================================================



// const puppeteer = require('puppeteer-extra');
// const StealthPlugin = require('puppeteer-extra-plugin-stealth');
// puppeteer.use(StealthPlugin());

// const fs = require('fs');
// const path = require('path');
// const os = require('os');
// const { spawn, execSync } = require('child_process');
// const { OBSWebSocket } = require('obs-websocket-js'); 

// // =========================================================================================
// // 🛡️ GLOBAL CRASH PREVENTION SHIELD
// // =========================================================================================
// process.on('uncaughtException', (err) => {
//     console.error('\n========================================');
//     console.error('[💥] UNCAUGHT EXCEPTION');
//     console.error(err);
//     console.error('========================================\n');
// });

// process.on('unhandledRejection', (reason) => {
//     console.error('\n========================================');
//     console.error('[💥] UNHANDLED REJECTION');
//     console.error(reason);
//     console.error('========================================\n');
// });

// const obs = new OBSWebSocket(); 

// // =========================================================================================
// // ⏱️ BIG VARIABLE: FORCE AUTO-REFRESH TIME
// // =========================================================================================
// const FORCE_REFRESH_MINUTES = 9; 
// const FORCE_REFRESH_MS = FORCE_REFRESH_MINUTES * 60 * 1000;
// const NO_REFRESH_DOMAINS = ['youtube.com', 'facebook.com', 'streamed.pk', 'cricstreams.', 'sport4u.online', 'website-vercel-helper-d-jaja-3-2.vercel.app', 'websitestream.netlify.app'];

// // =========================================================================================
// // 🛠️ OUR CUSTOM OVERLAY ENV VARIABLES
// // =========================================================================================
// const selectedQuality = process.env.STREAM_QUALITY || 'Original (1080p Max)';
// const selectedFormat = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
// const ENABLE_BLACK_OVERLAY = process.env.ENABLE_BLACK_OVERLAY || 'OFF';
// const BLACK_OVERLAY_OPACITY = process.env.BLACK_OVERLAY_OPACITY || '100';
// const ENABLE_STREAM_AUDIO = process.env.ENABLE_STREAM_AUDIO !== 'OFF';
// const ENABLE_BACKGROUND_AUDIO = process.env.ENABLE_BACKGROUND_AUDIO === 'ON'; 
// const ENABLE_PIC_OVERLAY = process.env.ENABLE_PIC_OVERLAY === 'ON';
// const ENABLE_TEXT_OVERLAY = process.env.ENABLE_TEXT_OVERLAY === 'ON';
// const VIDEO_OVERLAY_MODE = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
// const VIDEO_OVERLAY_POSITION = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
// const VIDEO_SHOW_TIME = parseInt(process.env.VIDEO_SHOW_TIME) || 10;
// const VIDEO_HIDE_TIME = parseInt(process.env.VIDEO_HIDE_TIME) || 5;

// const WATERMARK_ICON_INPUT = process.env.WATERMARK_ICON || 'Football ⚽';
// const CENTER_POWER_TEXT = process.env.CENTER_POWER_TEXT || 'None';
// let MATCH_ICON = '⚽';
// if (WATERMARK_ICON_INPUT.includes('Cricket')) MATCH_ICON = '🏏';
// else if (WATERMARK_ICON_INPUT.includes('Both')) MATCH_ICON = '⚽ 🏏';

// const SERVER_SELECTION = process.env.SERVER_SELECTION || 'None';
// const PROXY_ENGINE = process.env.PROXY_ENGINE || 'Cloudflare WARP (Recommended)';

// const YT_KEY = process.env.YOUTUBE_KEY || '';
// const FB_KEY = process.env.FACEBOOK_KEY || '';
// const PIC_URLS_INPUT = process.env.PIC_URLS || '';

// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH UEFA NATIONS LEAGUE)
// // =========================================================================================
// // const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// // const TEAM_DB = {
// //     // --- UEFA NATIONS LEAGUE A GROUPS ---
// //     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' },
// //     3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
// //     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
// //     7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
// //     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' },
// //     11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
// //     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' },
// //     15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

// //     // --- OTHER TOP COUNTRIES ---
// //     21: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 22: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
// //     23: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 24: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
// //     25: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 26: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
// //     27: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 28: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
// //     29: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 30: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

// //     // --- CLUBS (Original Wikimedia SVGs - No Size Errors) ---
// //     51: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
// //     52: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
// //     53: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
// //     54: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
// //     55: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
// //     56: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
// //     57: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
// //     58: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
// //     59: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
// //     60: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
// //     61: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' }
// // };


// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH ALL UEFA LEAGUES A, B, C, D)
// // =========================================================================================
// const SCOREBOARD_LEAGUE = process.env.SCOREBOARD_LEAGUE || 'OFF';
// const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// const TEAM_DB = {
//     // --- UEFA LEAGUE A ---
//     // Group A1
//     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' }, 3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
//     // Group A2
//     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' }, 7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
//     // Group A3
//     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' }, 11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
//     // Group A4
//     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' }, 15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

//     // --- UEFA LEAGUE B ---
//     // Group B1
//     17: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 18: { name: 'Switzerland', flag: 'https://flagcdn.com/w40/ch.png' }, 19: { name: 'Slovenia', flag: 'https://flagcdn.com/w40/si.png' }, 20: { name: 'North Macedonia', flag: 'https://flagcdn.com/w40/mk.png' },
//     // Group B2
//     21: { name: 'Hungary', flag: 'https://flagcdn.com/w40/hu.png' }, 22: { name: 'Ukraine', flag: 'https://flagcdn.com/w40/ua.png' }, 23: { name: 'Georgia', flag: 'https://flagcdn.com/w40/ge.png' }, 24: { name: 'Northern Ireland', flag: 'https://flagcdn.com/w40/gb-nir.png' },
//     // Group B3
//     25: { name: 'Israel', flag: 'https://flagcdn.com/w40/il.png' }, 26: { name: 'Austria', flag: 'https://flagcdn.com/w40/at.png' }, 27: { name: 'Republic of Ireland', flag: 'https://flagcdn.com/w40/ie.png' }, 28: { name: 'Kosovo', flag: 'https://flagcdn.com/w40/xk.png' },
//     // Group B4
//     29: { name: 'Poland', flag: 'https://flagcdn.com/w40/pl.png' }, 30: { name: 'Bosnia and Herzegovina', flag: 'https://flagcdn.com/w40/ba.png' }, 31: { name: 'Romania', flag: 'https://flagcdn.com/w40/ro.png' }, 32: { name: 'Sweden', flag: 'https://flagcdn.com/w40/se.png' },

//     // --- UEFA LEAGUE C ---
//     // Group C1
//     33: { name: 'Albania', flag: 'https://flagcdn.com/w40/al.png' }, 34: { name: 'Finland', flag: 'https://flagcdn.com/w40/fi.png' }, 35: { name: 'Belarus', flag: 'https://flagcdn.com/w40/by.png' }, 36: { name: 'San Marino', flag: 'https://flagcdn.com/w40/sm.png' },
//     // Group C2
//     37: { name: 'Montenegro', flag: 'https://flagcdn.com/w40/me.png' }, 38: { name: 'Armenia', flag: 'https://flagcdn.com/w40/am.png' }, 39: { name: 'Cyprus', flag: 'https://flagcdn.com/w40/cy.png' }, 40: { name: 'Latvia', flag: 'https://flagcdn.com/w40/lv.png' },
//     // Group C3
//     41: { name: 'Kazakhstan', flag: 'https://flagcdn.com/w40/kz.png' }, 42: { name: 'Slovakia', flag: 'https://flagcdn.com/w40/sk.png' }, 43: { name: 'Faroe Islands', flag: 'https://flagcdn.com/w40/fo.png' }, 44: { name: 'Moldova', flag: 'https://flagcdn.com/w40/md.png' },
//     // Group C4
//     45: { name: 'Iceland', flag: 'https://flagcdn.com/w40/is.png' }, 46: { name: 'Bulgaria', flag: 'https://flagcdn.com/w40/bg.png' }, 47: { name: 'Estonia', flag: 'https://flagcdn.com/w40/ee.png' }, 48: { name: 'Luxembourg', flag: 'https://flagcdn.com/w40/lu.png' },

//     // --- UEFA LEAGUE D ---
//     // Group D1
//     49: { name: 'Malta', flag: 'https://flagcdn.com/w40/mt.png' }, 50: { name: 'Gibraltar', flag: 'https://flagcdn.com/w40/gi.png' }, 51: { name: 'Andorra', flag: 'https://flagcdn.com/w40/ad.png' },
//     // Group D2
//     52: { name: 'Lithuania', flag: 'https://flagcdn.com/w40/lt.png' }, 53: { name: 'Azerbaijan', flag: 'https://flagcdn.com/w40/az.png' }, 54: { name: 'Liechtenstein', flag: 'https://flagcdn.com/w40/li.png' },

//     // --- OTHER TOP COUNTRIES ---
//     61: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 62: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
//     63: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 64: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
//     65: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 66: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
//     67: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 68: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
//     69: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 70: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

//     // --- CLUBS ---
//     81: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
//     82: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     83: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     84: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     85: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
//     86: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     87: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     88: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
//     89: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     90: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
//     91: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' },




// // --- PREMIER LEAGUE ---
//     101: { name: 'AFC Bournemouth', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     102: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     103: { name: 'Aston Villa', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     104: { name: 'Brentford', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     105: { name: 'Brighton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     106: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     107: { name: 'Coventry City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     108: { name: 'Crystal Palace', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     109: { name: 'Everton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     110: { name: 'Fulham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     111: { name: 'Hull City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     112: { name: 'Ipswich Town', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     113: { name: 'Leeds United', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     114: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' }, 
//     115: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     116: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     117: { name: 'Newcastle', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     118: { name: 'Nott\'m Forest', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     119: { name: 'Sunderland', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     120: { name: 'Tottenham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LALIGA ---
//     121: { name: 'Athletic Club', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     122: { name: 'Atletico Madrid', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     123: { name: 'CA Osasuna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     124: { name: 'Deportivo Alaves', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     125: { name: 'Elche CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     126: { name: 'FC Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     127: { name: 'Getafe CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     128: { name: 'Levante UD', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     129: { name: 'Malaga CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     130: { name: 'Rayo Vallecano', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     131: { name: 'RC Celta', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     132: { name: 'Deportivo La Coruna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     133: { name: 'Espanyol', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     134: { name: 'Real Betis', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     135: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' },
//     136: { name: 'Racing Santander', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     137: { name: 'Real Sociedad', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     138: { name: 'Sevilla FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     139: { name: 'Valencia CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     140: { name: 'Villarreal CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- BUNDESLIGA ---
//     141: { name: 'FC Koln', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     142: { name: 'Union Berlin', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     143: { name: 'Mainz 05', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     144: { name: 'Bayer Leverkusen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     145: { name: 'Borussia Dortmund', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     146: { name: 'M\'gladbach', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     147: { name: 'Eintracht Frankfurt', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     148: { name: 'FC Augsburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     149: { name: 'FC Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' },
//     150: { name: 'Schalke 04', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     151: { name: 'Hamburger SV', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     152: { name: 'RB Leipzig', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     153: { name: 'SC Freiburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     154: { name: 'SC Paderborn', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     155: { name: 'SV Elversberg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     156: { name: 'Werder Bremen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     157: { name: 'TSG Hoffenheim', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     158: { name: 'VfB Stuttgart', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LIGUE 1 ---
//     159: { name: 'AJ Auxerre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     160: { name: 'Angers SCO', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     161: { name: 'AS Monaco', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     162: { name: 'ES Troyes', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     163: { name: 'FC Lorient', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     164: { name: 'Le Havre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     165: { name: 'Le Mans', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     166: { name: 'LOSC Lille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     167: { name: 'OGC Nice', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     168: { name: 'Marseille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     169: { name: 'Lyon', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     170: { name: 'Paris FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     171: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     172: { name: 'RC Lens', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     173: { name: 'Strasbourg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     174: { name: 'Stade Brestois', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     175: { name: 'Stade Rennais', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     176: { name: 'Toulouse FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- CRICKET (OFFICIAL COUNTRY FLAGS) ---
//     201: { name: 'Afghanistan', flag: 'https://flagcdn.com/w40/af.png' }, 202: { name: 'Australia', flag: 'https://flagcdn.com/w40/au.png' },
//     203: { name: 'Bangladesh', flag: 'https://flagcdn.com/w40/bd.png' }, 204: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' },
//     205: { name: 'India', flag: 'https://flagcdn.com/w40/in.png' }, 206: { name: 'Ireland', flag: 'https://flagcdn.com/w40/ie.png' },
//     207: { name: 'New Zealand', flag: 'https://flagcdn.com/w40/nz.png' }, 208: { name: 'Pakistan', flag: 'https://flagcdn.com/w40/pk.png' },
//     209: { name: 'South Africa', flag: 'https://flagcdn.com/w40/za.png' }, 210: { name: 'Sri Lanka', flag: 'https://flagcdn.com/w40/lk.png' },
//     211: { name: 'West Indies', flag: 'https://flagcdn.com/w40/jm.png' }, 212: { name: 'Zimbabwe', flag: 'https://flagcdn.com/w40/zw.png' },
//     213: { name: 'Canada', flag: 'https://flagcdn.com/w40/ca.png' }, 214: { name: 'Namibia', flag: 'https://flagcdn.com/w40/na.png' },
//     215: { name: 'Nepal', flag: 'https://flagcdn.com/w40/np.png' }, 216: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
//     217: { name: 'Oman', flag: 'https://flagcdn.com/w40/om.png' }, 218: { name: 'Papua New Guinea', flag: 'https://flagcdn.com/w40/pg.png' },
//     219: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 220: { name: 'UAE', flag: 'https://flagcdn.com/w40/ae.png' },
//     221: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }
// };


// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)

// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)
// // =========================================================================================
// let picSequenceData = []; // Ab sirf string nahi, objects save honge { src, duration }

// async function loadAllPictures() {
//     if (!ENABLE_PIC_OVERLAY) return;
//     picSequenceData = [];
    
//     // 1. Local Images (2 Seconds = 2000ms)
//     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
//     let seqIndex = 1;
//     while(true) {
//         let found = false;
//         for (let ext of possiblePicExts) {
//             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
//             if (fs.existsSync(tempPath)) {
//                 let extName = ext.replace('.', '');
//                 if (extName === 'jpg') extName = 'jpeg';
//                 const base64Data = fs.readFileSync(tempPath).toString('base64');
//                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
//                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
//                 found = true;
//                 break;
//             }
//         }
//         if (!found) break; 
//         seqIndex++;
//     }

//     // 2. URL Images Download (1 Second = 1000ms)
//     const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.startsWith('http'));
//     for (let i = 0; i < urls.length; i++) {
//         try {
//             console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
//             const resp = await fetch(urls[i]);
//             const arrayBuffer = await resp.arrayBuffer();
//             const base64Data = Buffer.from(arrayBuffer).toString('base64');
//             const contentType = resp.headers.get('content-type') || 'image/jpeg';
//             picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
//             console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
//         } catch(e) {
//             console.log(`[❌] Failed to download URL Pic ${i+1}: ${urls[i]}`);
//         }
//     }
// }


// // async function loadAllPictures() {
// //     if (!ENABLE_PIC_OVERLAY) return;
// //     picSequenceData = [];
    
// //     // 1. Local Images (2 Seconds = 2000ms)
// //     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
// //     let seqIndex = 1;
// //     while(true) {
// //         let found = false;
// //         for (let ext of possiblePicExts) {
// //             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
// //             if (fs.existsSync(tempPath)) {
// //                 let extName = ext.replace('.', '');
// //                 if (extName === 'jpg') extName = 'jpeg';
// //                 const base64Data = fs.readFileSync(tempPath).toString('base64');
// //                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
// //                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
// //                 found = true;
// //                 break;
// //             }
// //         }
// //         if (!found) break; 
// //         seqIndex++;
// //     }

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     // const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.length > 0);

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     const urls = PIC_URLS_INPUT.split('::').map(u => u.trim()).filter(u => u.length > 0);
    
// //     for (let i = 0; i < urls.length; i++) {
// //         try {
// //             if (urls[i].startsWith('data:image')) {
// //                 // Agar input pehle se Base64 hai, toh seedha add kar do (Download ki zaroorat nahi)
// //                 picSequenceData.push({ src: urls[i], duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded Base64 Pic ${i+1} (1s)`);
                
// //             } else if (urls[i].startsWith('http')) {
// //                 // Agar normal URL hai, toh fetch karke Base64 banalo
// //                 console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
// //                 const resp = await fetch(urls[i]);
// //                 const arrayBuffer = await resp.arrayBuffer();
// //                 const base64Data = Buffer.from(arrayBuffer).toString('base64');
// //                 const contentType = resp.headers.get('content-type') || 'image/jpeg';
                
// //                 picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
// //             }
// //         } catch(e) {
// //             console.log(`[❌] Failed to process Pic ${i+1}`);
// //         }
// //     }
// // }


// // =========================================================================================
// // 🎬 VIDEO OVERLAY PRELOAD (Base64)
// // =========================================================================================
// let videoOverlayBase64 = null;
// if (VIDEO_OVERLAY_MODE !== 'OFF') {
//     const videoOverlayPath = path.join(process.cwd(), 'video', 'video1.mp4'); 
//     if (fs.existsSync(videoOverlayPath)) {
//         const base64Data = fs.readFileSync(videoOverlayPath).toString('base64');
//         videoOverlayBase64 = `data:video/mp4;base64,${base64Data}`;
//         console.log(`[🎬] Found Video Overlay: video1.mp4 loaded into memory successfully.`);
//     } else {
//         console.log(`[🎬] Video Overlay NOT found. Skipping video overlay function.`);
//     }
// }

// let RES_W = 1920, RES_H = 1080, BITRATE = 5000;
// if (selectedQuality === '360p') { RES_W = 640; RES_H = 360; BITRATE = 800; }
// else if (selectedQuality === '480p') { RES_W = 854; RES_H = 480; BITRATE = 1500; }
// else if (selectedQuality === '720p') { RES_W = 1280; RES_H = 720; BITRATE = 3000; }
// else if (selectedQuality === '1080p') { RES_W = 1920; RES_H = 1080; BITRATE = 4500; }

// if (selectedFormat.includes('Shorts')) { let temp = RES_W; RES_W = RES_H; RES_H = temp; }
// console.log(`[🚀] Smart Engine Locked to: ${RES_W}x${RES_H} @ ${BITRATE}kbps`);

// // =========================================================================================
// // 🔄 DYNAMIC URL PARSER & PHASE SCHEDULER
// // =========================================================================================
// function parseDurationToMs(str) {
//     if (!str || str.toLowerCase() === 'none') return null;
//     let ms = 0; const hMatch = str.match(/(\d+)\s*h/i); const mMatch = str.match(/(\d+)\s*m/i);
//     if (hMatch) ms += parseInt(hMatch[1]) * 60 * 60 * 1000;
//     if (mMatch) ms += parseInt(mMatch[1]) * 60 * 1000;
//     return ms > 0 ? ms : null;
// }

// let rawUrls = (process.env.TARGET_URLS || '').trim();
// let IS_EMPTY_URL = false; // 🟢 Naya flag

// // Agar input empty hai ya kisi ne "None" likha hai
// if (rawUrls === '' || rawUrls.toLowerCase() === 'none') {
//     rawUrls = 'about:blank::None'; // Black blank page set karega
//     IS_EMPTY_URL = true; // 🟢 Flag ON kar diya
// }

// let phases = [];
// rawUrls.split('|').forEach(phaseStr => {
//     let parts = phaseStr.split('::');
//     let urlsPart = parts[0].trim();
//     let durationPart = parts.length > 1 ? parts[1].trim() : 'None';
    
//     let phaseUrls = urlsPart.split(',').map(u => {
//     let trimmed = u.trim();
//     let hangThreshold = 8000; 
//     if (trimmed.startsWith('!')) { hangThreshold = 20000; trimmed = trimmed.substring(1); }
//     // 🟢 UPDATE: Agar 'about:blank' hai toh uske aage https:// mat lagao
//     if (!trimmed.startsWith('http') && trimmed !== 'about:blank') trimmed = 'https://' + trimmed;
//     return { url: trimmed, hangTime: hangThreshold };
// }).filter(u => u.url !== 'https://');
    
//     if (phaseUrls.length > 0) {
//         phases.push({ urls: phaseUrls, durationStr: durationPart, durationMs: parseDurationToMs(durationPart) });
//     }
// });

// if (phases.length === 0) {
//     phases.push({ urls: [{ url: 'https://dadocric.st/player.php?id=starsp3&v=m', hangTime: 8000 }], durationStr: 'None', durationMs: null });
// }

// let currentPhaseIndex = 0;
// let urlList = phases[currentPhaseIndex].urls;
// let currentUrlIndex = 0;
// let phaseEndTime = null;

// console.log(`\n[📅] TOTAL SCHEDULED MATCHES/PHASES: ${phases.length}`);
// phases.forEach((p, i) => console.log(`  -> Phase ${i + 1}: ${p.urls.length} URLs | Duration: ${p.durationStr}`));

// // Single System Variables
// let browserArgs = []; 
// let browser = null; 
// let page = null;
// let obsProcess = null; let audioProcesses = [];

// async function createBrowserInstance(args) {
//     return await puppeteer.launch({
//         headless: false, 
//         defaultViewport: { width: RES_W, height: RES_H },
//         ignoreDefaultArgs: ['--enable-automation'], 
//         args: args
//     });
// }

// // =========================================================================================
// // 🛡️ OVERLAYS (Restored to Original)
// // =========================================================================================
// async function injectBlackOverlay(page) {
//     if (!page || ENABLE_BLACK_OVERLAY === 'OFF') return;
//     try {
//         await page.evaluate((overlayMode, opacityVal) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-black-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-black-overlay';
                        
//                         let rawOpacity = parseInt(opacityVal);
//                         let mainOpacity = rawOpacity > 100 ? 1 : (rawOpacity / 100);
//                         let baseCss = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; pointer-events: none !important; z-index: 2147483646 !important; opacity: ${mainOpacity} !important;`;
                        
//                         if (overlayMode.includes('Borders')) {
//                             container.style.cssText = baseCss;
//                             const topBlock = document.createElement('div'); topBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 40% !important; background-color: #000000 !important;`;
//                             const bottomBlock = document.createElement('div'); bottomBlock.style.cssText = `position: absolute !important; bottom: 0 !important; left: 0 !important; width: 100% !important; height: 30% !important; background-color: #000000 !important;`;
//                             const leftBlock = document.createElement('div'); leftBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 20% !important; height: 100% !important; background-color: #000000 !important;`;
//                             const rightBlock = document.createElement('div'); rightBlock.style.cssText = `position: absolute !important; top: 0 !important; right: 0 !important; width: 40% !important; height: 100% !important; background-color: #000000 !important;`;
//                             container.appendChild(topBlock); container.appendChild(bottomBlock); container.appendChild(leftBlock); container.appendChild(rightBlock);
//                         } else if (overlayMode.includes('Full Black')) { 
//                             container.style.cssText = baseCss + `background-color: #000000 !important;`; 
//                         } else if (overlayMode.includes('Tiny Holes')) { 
//                             let holeSize = 1;
//                             let extraDim = 0;
                            
//                             // Agar 100% se zyada ho, toh holes shrink honge aur overall shade dark hoga
//                             if (rawOpacity > 100) {
//                                 holeSize = Math.max(0.1, 1 - ((rawOpacity - 100) / 100)); // Shrinks hole physical size
//                                 extraDim = Math.min(1, (rawOpacity - 100) / 100);         // Increases background darkness
//                             }
                            
//                             // Updated Tiny Holes Pattern
//                             container.style.cssText = baseCss + `background-image: radial-gradient(circle, transparent ${holeSize}px, #000000 ${holeSize + 0.5}px) !important; background-size: 6px 6px !important; background-color: rgba(0, 0, 0, ${extraDim}) !important;`; 
                            
//                             // Aggressive Dimmer for 100+ Opacity
//                             if (rawOpacity > 100) {
//                                 const darkBlanket = document.createElement('div');
//                                 darkBlanket.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 100% !important; background-color: rgba(0, 0, 0, ${extraDim * 0.7}) !important; pointer-events: none !important; border: none !important; z-index: 1 !important;`;
//                                 container.appendChild(darkBlanket);
//                             }
//                         }
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, ENABLE_BLACK_OVERLAY, BLACK_OVERLAY_OPACITY);
//     } catch (e) {}
// }

// async function injectOfficialWatermark(page) {
//      if (!page || !ENABLE_TEXT_OVERLAY) return;
//      try {
//         await page.evaluate((icon, powerText) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-watermark')) {
//                         const overlay = document.createElement('div'); overlay.id = 'sport4u-watermark';

//                         let powerTextHTML = '';
//                         if (powerText && powerText.toLowerCase() !== 'none' && powerText.trim() !== '') {
//                             powerTextHTML = `
//                                 <div style="
//                                     display: inline-block;
//                                     font-size: 5.5vmin; 
//                                     font-weight: 900; 
//                                     text-transform: uppercase;
//                                     letter-spacing: 3px;
//                                     margin-bottom: 2vh;
//                                     padding: 1.2vh 4vw;
//                                     border-radius: 12px;
//                                     color: #ffffff; /* Solid White Text for 100% visibility */
//                                     text-shadow: 2px 2px 4px rgba(0,0,0,1), 0 0 15px rgba(255,255,255,0.6);
//                                     /* Box ka background jo color change karega */
//                                     background: linear-gradient(90deg, rgba(229, 9, 20, 0.85), rgba(255, 115, 0, 0.85), rgba(122, 0, 255, 0.85), rgba(229, 9, 20, 0.85));
//                                     background-size: 200% auto;
//                                     border: 2px solid rgba(255, 255, 255, 0.5);
//                                     box-shadow: 0 10px 25px rgba(0, 0, 0, 0.9), 0 0 25px rgba(255, 115, 0, 0.6);
//                                     animation: bgBoxShift 3s linear infinite, floatPulse 4s ease-in-out infinite;
//                                 ">
//                                     ${powerText}
//                                 </div>
//                             `;
//                         }

//                         overlay.innerHTML = `
//                             <div style="
//                                 font-size: 3.5vmin; 
//                                 margin-top: 2vh; 
//                                 color: #dddddd; 
//                                 text-shadow: 1px 1px 2px #000; 
//                                 text-align: center;
//                                 padding: 3vh;
//                                 border-radius: 15px;
//                                 background: linear-gradient(270deg, #1a0b1c, #0d1a26, #1c110a, #0a1c13, #1c0a0a);
//                                 background-size: 800% 800%;
//                                 animation: moveBg 12s ease infinite, colorShift 120s linear infinite;
//                             ">
//                                 ${powerTextHTML}

//                                 <div style="font-weight: bold; margin-bottom: 1vh;">Guys, please support me ❤️🙏</div>
//                                 <div style="font-size: 2.8vmin; color: #ffffff; font-style: italic; opacity: 0.95;">
//                                     "Before you skip this video, please check the pinned comment... Without it, my hard work feels incomplete. 😢👇"
//                                 </div>
                                
//                                 <div style="
//                                     display: flex;
//                                     justify-content: flex-end;
//                                     padding-right: 4%;
//                                     margin-top: 1.6vh;
//                                 ">
//                                     <div style="
//                                         display: inline-flex;
//                                         align-items: center;
//                                         gap: 6px;
//                                         background: linear-gradient(180deg, #0f3d29 0%, #061f14 100%);
//                                         border: 1.5px solid #d4af37;
//                                         color: #f3d478;
//                                         font-family: 'Georgia', serif;
//                                         font-weight: 700;
//                                         font-size: 2vmin;
//                                         letter-spacing: 1px;
//                                         padding: 0.5vh 2.2vw;
//                                         border-radius: 50px;
//                                         box-shadow: 0 4px 14px rgba(0, 0, 0, 0.7), 0 0 12px rgba(46, 204, 113, 0.25);
//                                     ">
//                                         TRUSTED & VERIFIED <span style="color: #4ade80; font-family: sans-serif; font-weight: 900;">✔</span>
//                                     </div>
//                                 </div>
//                             </div>

//                             <style>
//                                 @keyframes moveBg { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
//                                 @keyframes colorShift { 0% { filter: hue-rotate(0deg); } 100% { filter: hue-rotate(3600deg); } }
                                
//                                 /* Box Background Animation */
//                                 @keyframes bgBoxShift { to { background-position: 200% center; } }
                                
//                                 /* Floating and Pulsing Animation */
//                                 @keyframes floatPulse { 
//                                     0%, 100% { transform: translateY(0px) scale(1); box-shadow: 0 10px 25px rgba(0,0,0,0.9), 0 0 25px rgba(255, 115, 0, 0.6); } 
//                                     50% { transform: translateY(-8px) scale(1.03); box-shadow: 0 15px 35px rgba(0,0,0,1), 0 0 40px rgba(122, 0, 255, 0.8); } 
//                                 }
//                             </style>
//                         `;
                        
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important; background-color: rgba(0, 0, 0, 0.70) !important; color: #ffffff !important; padding: 1vh 2vw !important; font-family: 'Segoe UI', Arial, sans-serif !important; font-size: 4vmin !important; font-weight: bold !important; text-align: center !important; border-top: 0.3vmin solid #e50914 !important; border-bottom: 0.3vmin solid #e50914 !important; width: 100vw !important; height: auto !important; max-height: none !important; overflow: visible !important; box-sizing: border-box !important; display: flex !important; flex-direction: column !important; justify-content: flex-start !important; align-items: center !important; pointer-events: none !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, MATCH_ICON, CENTER_POWER_TEXT); 
//     } catch (e) {}
// }

// async function injectRandomPicOverlay(page) {
//     if (!page || !ENABLE_PIC_OVERLAY || picSequenceData.length === 0) return;
//     try {
//         await page.evaluate((picArray) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-random-pic')) {
//                         const overlay = document.createElement('img'); overlay.id = 'sport4u-random-pic';
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; object-fit: contain !important; z-index: 2147483647 !important; pointer-events: none !important; display: none !important; background-color: transparent !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
                        
//                         function triggerRandomShow() {
//                             if (!document.getElementById('sport4u-random-pic')) return; 
//                             const nextShowDelay = Math.floor(Math.random() * (15000 - 5000 + 1)) + 5000;
//                             setTimeout(() => {
//                                 const img = document.getElementById('sport4u-random-pic');
//                                 if (img) {
//                                     img.style.setProperty('display', 'block', 'important');
//                                     let currentSeqIndex = 0; 
//                                     img.src = picArray[currentSeqIndex].src; 
                                    
//                                     function showNext() {
//                                         currentSeqIndex++;
//                                         if(currentSeqIndex >= picArray.length) { 
//                                             img.style.setProperty('display', 'none', 'important'); 
//                                             triggerRandomShow(); 
//                                         } else { 
//                                             img.src = picArray[currentSeqIndex].src; 
//                                             setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                         }
//                                     }
//                                     setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                 }
//                             }, nextShowDelay);
//                         }
//                         triggerRandomShow();
//                     }
//                 } catch(e) {}
//             }, 2000); 
//         }, picSequenceData);
//     } catch (e) {}
// }

// async function injectVideoOverlay(page) {
//     if (!page || !videoOverlayBase64 || VIDEO_OVERLAY_MODE === 'OFF') return;
//     try {
//         await page.evaluate((base64Video, mode, position, showSecs, hideSecs) => {
//             let videoState = 'waiting'; 
//             let secondsCounter = 0;
//             setInterval(() => {
//                 try {
//                     let vid = document.getElementById('sport4u-video-overlay');
//                     if (!vid) {
//                         vid = document.createElement('video');
//                         vid.id = 'sport4u-video-overlay'; vid.src = base64Video; vid.muted = true; vid.playsInline = true; vid.loop = true;
                        
//                         // Smart Positioning System
//                         let posCss = '';
//                         if (position === 'Top Left') posCss = 'top: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Top Right') posCss = 'top: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Top Center') posCss = 'top: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
//                         else if (position === 'Middle Center') posCss = 'top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;';
//                         else if (position === 'Bottom Left') posCss = 'bottom: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Bottom Right') posCss = 'bottom: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Bottom Center') posCss = 'bottom: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
                        
//                         vid.style.cssText = `position: fixed !important; width: 25vw !important; z-index: 2147483648 !important; pointer-events: none !important; background-color: transparent !important; transition: opacity 1s ease-in-out !important; border-radius: 12px !important; box-shadow: 0px 10px 30px rgba(0,0,0,0.8) !important; opacity: 0 !important; ${posCss}`;
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(vid);
                        
//                         if (mode.includes('Always ON')) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.play().catch(()=>{}); 
//                         }
//                         videoState = 'waiting'; secondsCounter = 0;
//                     }
//                     if (mode.includes('Always ON')) { if (vid.paused) vid.play().catch(()=>{}); return; }
                    
//                     if (videoState === 'waiting') {
//                         secondsCounter++;
//                         if (secondsCounter >= hideSecs) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.currentTime = 0; 
//                             vid.play().catch(()=>{}); 
//                             videoState = 'playing'; 
//                             secondsCounter = 0; 
//                         }
//                     } else if (videoState === 'playing') {
//                         secondsCounter++;
//                         if (secondsCounter >= showSecs) { 
//                             vid.style.setProperty('opacity', '0', 'important'); 
//                             vid.pause(); 
//                             videoState = 'waiting'; 
//                             secondsCounter = 0; 
//                         }
//                     }
//                 } catch(e) {}
//             }, 1000); 
// }, videoOverlayBase64, VIDEO_OVERLAY_MODE, VIDEO_OVERLAY_POSITION, VIDEO_SHOW_TIME, VIDEO_HIDE_TIME);
//     } catch (e) {}
// }

// async function injectScoreboardOverlay(page) {
//     if (!page || SCOREBOARD_MATCHES === 'OFF' || SCOREBOARD_MATCHES.trim() === '') return;
//     try {
//         await page.evaluate((matchesStr, teamDB) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-scoreboard-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-scoreboard-overlay';
                        
//                         // Bottom 30% Fixed Container
//                         container.style.cssText = `position: fixed !important; bottom: 0 !important; left: 0 !important; width: 100vw !important; height: 35vh !important; pointer-events: none !important; z-index: 2147483648 !important; background: rgba(0, 0, 0, 0.75) !important; padding: 1.5vh 2vw !important; box-sizing: border-box !important; border-top: 2px solid #e50914 !important; display: flex !important; flex-direction: column !important; flex-wrap: wrap !important; align-content: flex-start !important; gap: 0.5vh 3vw !important;`;

//                         // Pura text pehle '|' se todain taake Leagues alag ho jayein
//                         let leagueGroups = matchesStr.split('|').map(g => g.trim()).filter(g => g.length > 0);

//                         leagueGroups.forEach((group) => {
//                             // Har group ko '=' se todain taake League Name aur Matches alag hon
//                             let parts = group.split('=');
//                             let leagueName = parts.length > 1 ? parts[0].trim() : '';
//                             let matchData = parts.length > 1 ? parts[1].trim() : parts[0].trim();

//                             // 🏆 Agar League ka naam hai, toh pehle uska title render karein
//                             if (leagueName) {
//                                 const headerRow = document.createElement('div');
//                                 headerRow.style.cssText = `width: max-content; color: #ffcc00; font-size: 3vmin; font-weight: 900; font-family: 'Segoe UI', Arial, sans-serif; text-transform: uppercase; letter-spacing: 1px; margin-top: 1vh; margin-bottom: 0.5vh; text-shadow: 1px 1px 2px rgba(0,0,0,0.8); border-bottom: 1px solid rgba(255, 204, 0, 0.5); padding-bottom: 0.2vh;`;
//                                 headerRow.innerText = leagueName;
//                                 container.appendChild(headerRow);
//                             }

//                             // Ab Matches ko '&' se todain aur render karein
//                             let matches = matchData.split('&').map(m => m.trim()).filter(m => m.length > 0);
                            
//                             matches.forEach((matchStr) => {
//                                 let teamParts = matchStr.split(',').map(p => p.trim());
//                                 let t1Id = teamParts[0]; 
//                                 let t2Id = teamParts[1];

//                                 let defaultImg = 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg';
//                                 let t1 = teamDB[t1Id] || { name: 'Team ' + t1Id, flag: defaultImg };
//                                 let t2 = teamDB[t2Id] || { name: 'Team ' + t2Id, flag: defaultImg };

//                                 const row = document.createElement('div');
//                                 row.style.cssText = `display: flex; justify-content: space-between; align-items: center; background: rgba(230, 235, 230, 0.95); border-radius: 4px; padding: 0.5vh 1.5vw; box-shadow: 0 2px 4px rgba(0,0,0,0.5); width: max-content; min-width: 32vw; max-height: 4vh; overflow: hidden; margin-bottom: 0.5vh;`;

//                                 row.innerHTML = `
//                                     <div style="display: flex; align-items: center; justify-content: flex-end; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         ${t1.name} 
//                                         <img src="${t1.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-left: 1vw;">
//                                     </div>
//                                     <div style="padding: 0 1.5vw; font-size: 3vmin; font-weight: 900; color: #333; font-family: 'Courier New', monospace;">
//                                         -
//                                     </div>
//                                     <div style="display: flex; align-items: center; justify-content: flex-start; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         <img src="${t2.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-right: 1vw;"> 
//                                         ${t2.name}
//                                     </div>
//                                 `;
//                                 container.appendChild(row);
//                             });
//                         });

//                         let target = document.body || document.documentElement;
//                         if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 2000);
//         }, SCOREBOARD_MATCHES, TEAM_DB);
//     } catch(e) {}
// }

// async function applyAllOverlays(page) {
//     if(!page) return;
//     await injectBlackOverlay(page);
//     await injectOfficialWatermark(page);
//     await injectRandomPicOverlay(page);
//     await injectVideoOverlay(page);
//     await injectScoreboardOverlay(page); // SCOREBOARD ACTIVATED
// }

// // =========================================================================================
// // 🛡️ NETWORK BLOCKER & FIREWALL
// // =========================================================================================
// async function setupNetworkAdBlocker(p) {
//     if (!p) return;
//     try {
//         await p.setRequestInterception(true);
//         p.on('request', (request) => {
//             const url = request.url().toLowerCase();
//             const type = request.resourceType();

//             if (request.isNavigationRequest() && request.frame() === p.mainFrame()) {
//                 const targetUrl = request.url().toLowerCase();
//                 const adKeywords = ['popads', 'exoclick', 'adsterra', 'onclickads', 'jerkmate', 'adrevenue', 'fanduel', 'bet', 'casino'];
//                 if (adKeywords.some(keyword => targetUrl.includes(keyword))) {
//                     request.abort().catch(()=>{});
//                     return;
//                 }
//             }

//             if (url.includes('popads') || url.includes('exoclick') || url.includes('adsterra') || url.includes('onclickads') || url.includes('jerkmate') || url.includes('adrevenue') || url.includes('fanduel') || url.includes('doubleclick') || (type === 'script' && (url.includes('analytics') || url.includes('tracking') || url.includes('ad-delivery') || url.includes('pop') || url.includes('zone')))) {
//                 request.abort().catch(()=>{});
//             } else {
//                 request.continue().catch(()=>{});
//             }
//         });
//     } catch (e) {}
// }

// async function applyPreloadFirewall(p) {
//     if (!p) return;
//     try {
//         await p.evaluateOnNewDocument(() => {
//             const originalAttachShadow = Element.prototype.attachShadow;
//             Element.prototype.attachShadow = function(init) {
//                 if (init && init.mode === 'closed') init.mode = 'open'; 
//                 const shadowRoot = originalAttachShadow.call(this, init);
//                 const observer = new MutationObserver(() => {
//                     const adElements = shadowRoot.querySelectorAll('in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"], [src*="adexchangerapid"]');
//                     if (adElements.length > 0) { this.remove(); }
//                 });
//                 observer.observe(shadowRoot, { childList: true, subtree: true });
//                 return shadowRoot;
//             };
//             Element.prototype.attachShadow.toString = function() { return "function attachShadow() { [native code] }"; };
//             window.alert = function() {}; window.confirm = function() { return true; }; window.prompt = function() { return null; }; window.open = function() { return null; };
//             Object.defineProperty(window, 'onbeforeunload', { configurable: true, get: function() { return null; }, set: function() { return null; } });
//             document.addEventListener('click', (e) => {
//                 const target = e.target;
//                 if (target && (target.tagName === 'A' || target.closest('a'))) {
//                     const link = target.tagName === 'A' ? target : target.closest('a');
//                     if (link.href && !link.href.includes(window.location.hostname) && !link.href.includes('javascript')) {
//                         e.preventDefault(); e.stopPropagation(); return false;
//                     }
//                 }
//             }, true);

//             const style = document.createElement('style');
//             // FIX 1: Pichli baar wali opacity: 0 hata di taake video fullscreen ho sake
//             style.textContent = `html, body { background-color: #000000 !important; overflow: hidden !important; } in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"] { display: none !important; opacity: 0 !important; pointer-events: none !important; }`;
//             document.documentElement.appendChild(style);

//             // FIX 2: Naya URL khulte hi puri website ke upar Instant Black Shield laga di
//             if (window.self === window.top) {
//                 const observer = new MutationObserver(() => {
//                     if (document.body && !document.getElementById('instant-black-shield')) {
//                         const shield = document.createElement('div');
//                         shield.id = 'instant-black-shield';
//                         shield.style.cssText = 'position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; background-color: #000000 !important; z-index: 2147483646 !important;';
//                         document.documentElement.appendChild(shield);
//                         observer.disconnect();
//                     }
//                 });
//                 observer.observe(document.documentElement, { childList: true, subtree: true });
//             }
//         });
//     } catch (e) {}
// }

// // =========================================================================================
// // 🛡️ UI OVERLAYS
// // =========================================================================================
// async function showLoadingUI(page, title, sub) {
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return; // 🛑 Empty URL par Reconnecting/Loading spinners block kar do
//     try {
//         await page.evaluate((t, s) => {
//             if (window.self !== window.top) return;
//             let overlay = document.getElementById('smart-stream-overlay');
//             if (overlay) {
//                 const titleEl = overlay.querySelector('.stream-title');
//                 const subEl = overlay.querySelector('.stream-sub');
//                 if (titleEl) titleEl.innerHTML = t;
//                 if (subEl) subEl.innerHTML = s;
//                 overlay.style.setProperty('display', 'flex', 'important');
//                 overlay.style.setProperty('opacity', '1', 'important');
//                 overlay.style.setProperty('z-index', '2147483647', 'important');
//             } else {
//                 overlay = document.createElement('div');
//                 overlay.id = 'smart-stream-overlay';
//                 overlay.innerHTML = `
//                     <style>
//                         #smart-stream-overlay { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; background: #000000 !important; z-index: 2147483647 !important; display: flex !important; flex-direction: column !important; justify-content: center !important; align-items: center !important; color: #ffffff !important; font-family: -apple-system, BlinkMacSystemFont, sans-serif !important; pointer-events: all !important; }
//                         .stream-spinner { width: 80px; height: 80px; border: 6px solid rgba(255, 255, 255, 0.1); border-top: 6px solid #e50914; border-radius: 50%; animation: spin-overlay 1s linear infinite; margin-bottom: 25px; box-shadow: 0 0 25px rgba(229, 9, 20, 0.4); }
//                         .progress-container { width: 300px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 10px; margin-bottom: 30px; overflow: hidden; position: relative; }
//                         .progress-bar-fill { width: 100%; height: 100%; background: linear-gradient(90deg, #e50914, #ff4d4d); position: absolute; left: -100%; animation: shift-progress 2s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
//                         @keyframes spin-overlay { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
//                         @keyframes shift-progress { 0% { left: -100%; } 50% { left: 0; } 100% { left: 100%; } }
//                         .stream-title { font-size: 36px !important; font-weight: 800 !important; letter-spacing: 3px !important; margin-bottom: 15px !important; text-transform: uppercase !important; text-shadow: 0px 4px 10px rgba(0,0,0,0.8) !important; }
//                         .stream-sub { font-size: 20px !important; color: #cccccc !important; text-align: center !important; line-height: 1.6 !important; }
//                     </style>
//                     <div class="stream-spinner"></div>
//                     <div class="progress-container"><div class="progress-bar-fill"></div></div>
//                     <div class="stream-title">${t}</div>
//                     <div class="stream-sub">${s}</div>
//                 `;
//                 document.documentElement.appendChild(overlay);
//             }
//         }, title, sub);
//     } catch (e) {}
// }

// async function hideLoadingUI(page) {
//     try {
//         await page.evaluate(() => {
//             // FIX 3: Jab video ready ho jaye, toh Spinner aur Black Shield dono ko aik sath hata do
//             const overlays = document.querySelectorAll('#smart-stream-overlay, #instant-black-shield');
//             overlays.forEach(overlay => overlay.remove());
//         });
//     } catch (e) {}
// }

// function setupOBSConfig() {
//     const obsDir = path.join(os.homedir(), '.config', 'obs-studio');
//     const profilesDir = path.join(obsDir, 'basic', 'profiles', 'Untitled');
//     const scenesDir = path.join(obsDir, 'basic', 'scenes');

//     fs.mkdirSync(profilesDir, { recursive: true }); fs.mkdirSync(scenesDir, { recursive: true });

//     fs.writeFileSync(path.join(obsDir, 'global.ini'), `[General]\nLicenseAccepted=true\n[BasicWindow]\nShowAutoConfig=false\nWarned=true\n[OBSWebSocket]\nServerEnabled=true\nServerPort=4455\nServerPassword=secret\n`);
    
//     fs.writeFileSync(path.join(profilesDir, 'basic.ini'), `[General]
// Name=Untitled
// [Video]
// BaseCX=${RES_W}
// BaseCY=${RES_H}
// OutputCX=${RES_W}
// OutputCY=${RES_H}
// FPSCommon=30
// [Output]
// Mode=Advanced
// [AdvOut]
// TrackIndex=1
// RecType=Standard
// Encoder=obs_x264
// [obs_x264]
// bitrate=${BITRATE}
// keyint_sec=2
// preset=ultrafast
// profile=main
// tune=zerolatency
// `);

//     let rtmpServer = ""; let streamKey = "";
//     if (YT_KEY && YT_KEY.trim() !== '') {
//         rtmpServer = "rtmp://a.rtmp.youtube.com/live2/"; streamKey = YT_KEY.trim();
//         console.log(`[🚀] TARGET PLATFORM: YOUTUBE`);
//     } else if (FB_KEY && FB_KEY.trim() !== '') {
//         rtmpServer = "rtmps://live-api-s.facebook.com:443/rtmp/"; streamKey = FB_KEY.trim(); 
//         console.log(`[🚀] TARGET PLATFORM: FACEBOOK`);
//     } else {
//         console.log(`[❌] ERROR: Kam az kam ek Stream Key (YouTube ya Facebook) daalna zaroori hai!`);
//         process.exit(1);
//     }

//     const serviceJson = { "settings": { "server": rtmpServer, "key": streamKey }, "type": "rtmp_custom" };
//     fs.writeFileSync(path.join(profilesDir, 'service.json'), JSON.stringify(serviceJson, null, 2));

//     const sceneJson = {
//         "current_scene": "WaitingScene", "current_program_scene": "WaitingScene", "name": "Untitled",
//         "scene_order": [{"name": "WaitingScene"}, {"name": "MainScene"}],
//         "sources": [
//             { "id": "xshm_input", "name": "Screen", "settings": { "show_cursor": false } },
//             { "id": "pulse_output_capture", "name": "Audio", "settings": {} },
//             { "id": "scene", "name": "MainScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true}, {"name": "Audio", "id": 2, "visible": true} ] } },
//             { "id": "scene", "name": "WaitingScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true} ] } }
//         ]
//     };
//     fs.writeFileSync(path.join(scenesDir, 'Untitled.json'), JSON.stringify(sceneJson, null, 2));
// }

// async function forcePlayerFullscreen(p) {
//     if (!p) return;
//     try {
//         await p.evaluate(() => {
//             document.documentElement.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('overflow', 'hidden', 'important');
//             document.documentElement.style.setProperty('overflow', 'hidden', 'important');

//             let iframes = Array.from(document.querySelectorAll('iframe'));
//             let mainIframe = null; let maxScore = -1;
//             iframes.forEach(ifr => {
//                 let w = ifr.clientWidth; let h = ifr.clientHeight; let area = w * h;
//                 if (area < 5000) return; let score = area;
//                 if (ifr.hasAttribute('allowfullscreen') || ifr.hasAttribute('webkitallowfullscreen')) score += 10000000;
//                 if (h > w) score = -1;
//                 if (score > maxScore) { maxScore = score; mainIframe = ifr; }
//             });

//             if (mainIframe) {
//                 iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                 mainIframe.style.setProperty('position', 'fixed', 'important');
//                 mainIframe.style.setProperty('top', '0px', 'important');
//                 mainIframe.style.setProperty('left', '0px', 'important');
//                 mainIframe.style.setProperty('width', '100vw', 'important');
//                 mainIframe.style.setProperty('height', '100vh', 'important');
//                 mainIframe.style.setProperty('z-index', '2147483645', 'important'); 
//                 mainIframe.style.setProperty('background-color', 'black', 'important');
//                 mainIframe.style.setProperty('border', 'none', 'important');
//                 mainIframe.style.setProperty('opacity', '1', 'important');
//                 mainIframe.style.setProperty('display', 'block', 'important');
//                 mainIframe.style.setProperty('visibility', 'visible', 'important');
//             }

//             const junkClasses = '.chat, #chat, header, footer, .sidebar, .banner, .ads, [class*="overlay"]:not(#smart-stream-overlay):not(#stream-recovery-overlay):not(#sport4u-watermark):not(#sport4u-black-overlay):not(#sport4u-random-pic):not(#sport4u-video-overlay)';
//             document.querySelectorAll(junkClasses).forEach(el => { try { el.remove(); } catch(e){ el.style.setProperty('display', 'none', 'important'); } });
//         });
//     } catch(e) {}
// }

// async function waitForActiveVisualReady(p) {
//     // 🟢 Agar black screen hai toh video dhundhne ka 20s wait bypass kar do
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return true; 
    
//     if (!p) return false;
//     let readyCount = 0;
//     for (let i = 0; i < 40; i++) { // Max 20 seconds
//         try {
//             const framePromises = p.frames().map(async (frame) => {
//                 if (frame.isDetached()) return false;
//                 try {
//                     return await frame.evaluate(() => {
//                         const v = document.querySelector('video:not(#sport4u-video-overlay)');
//                         return (v && !v.paused && v.currentTime > 0);
//                     });
//                 } catch(err) { return false; }
//             });
            
//             const results = await Promise.all(framePromises);
//             const isReady = results.some(r => r === true);
            
//             if (isReady) readyCount++; else readyCount = 0;
//             if (readyCount >= 3) return true; // 3 baar tasalli karega
//         } catch(e) {}
//         await new Promise(r => setTimeout(r, 500));
//     }
//     return false;
// }

// async function triggerSmartUnmute(p) {
//     for (const frame of p.frames()) {
//         try {
//             if (frame.isDetached()) continue;
//             await frame.evaluate(() => {
//                 const potentialElements = Array.from(document.querySelectorAll('button, div, span, a, i'));
//                 potentialElements.forEach(el => {
//                     const text = (el.innerText || el.textContent || '').trim().toUpperCase();
//                     const onClickStr = (el.getAttribute('onclick') || '').toLowerCase();
//                     const matchesText = text.includes('UNMUTE') || text.includes('MUTE ME') || text.includes('STREAM UNMUTE') || text.includes('AUDIO');
//                     const matchesJS = onClickStr.includes('unmute') || onClickStr.includes('volume') || onClickStr.includes('audio');
//                     if (matchesText || matchesJS) {
//                         const rect = el.getBoundingClientRect();
//                         const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';
//                         if (isVisible) { try { el.click(); } catch(e) {} try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } catch(e) {} }
//                     }
//                 });
//                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(media => { if (media.muted) { media.muted = false; media.volume = 1.0; } });
//             }).catch(() => {});
//         } catch (e) {}
//     }
// }

// async function initializeVideo(p, startMuted) {
//     if (!p) return;
    
//     // 🔴 FIX 1: Agar YAML mein audio OFF hai, toh stream ko permanently mute kar do
//     if (!ENABLE_STREAM_AUDIO) startMuted = true;
    
//     try {
//         if (SERVER_SELECTION !== 'None') {
//             console.log(`[*] Clicking specific Server: ${SERVER_SELECTION}`);
//             let serverClicked = false; let serverAttempts = 0;
//             while (!serverClicked && serverAttempts < 10) { 
//                 serverAttempts++;
//                 try {
//                     const clickSuccess = await p.evaluate((serverName) => {
//                         const buttons = Array.from(document.querySelectorAll('button'));
//                         const targetBtn = buttons.find(b => b.innerText && b.innerText.trim().includes(serverName));
//                         if (targetBtn) { targetBtn.click(); return true; }
//                         return false;
//                     }, SERVER_SELECTION);
//                     if (clickSuccess) { serverClicked = true; await new Promise(r => setTimeout(r, 2000)); await p.bringToFront(); } 
//                     else await new Promise(r => setTimeout(r, 2000));
//                 } catch (err) { await new Promise(r => setTimeout(r, 2000)); }
//             }
//         }

//         console.log('[*] Checking if Video is Autoplaying or Needs a Play Button...');
//         let isVideoPlaying = false; let attempts = 0;

//         while (!isVideoPlaying && attempts < 15) {
//             for (const frame of p.frames()) {
//                 try {
//                     if (frame.isDetached()) continue;
//                     const autoPlayed = await frame.evaluate(() => {
//                         let playing = false;
//                         document.querySelectorAll('video:not(#sport4u-video-overlay)').forEach(v => { 
//                             if (v.clientWidth > 50) { 
//                                 // 🟢 KING1 FIX: Force Unmute & Play aggressive check
//                                 if (v.paused) {
//                                     v.muted = false;
//                                     v.volume = 1.0;
//                                     v.play().catch(()=>{}); 
//                                 }
//                                 if (!v.paused && v.currentTime > 0) {
//                                     v.muted = false; 
//                                     v.volume = 1.0; 
//                                     playing = true; 
//                                 }
//                             } 
//                         });
//                         return playing;
//                     });
//                     if (autoPlayed) { isVideoPlaying = true; break; }

//                     const playBtn = await frame.$('.jw-icon-display[aria-label="Play"], button[data-plyr="play"], .vjs-big-play-button, [class*="unmute"], .fp-play, .play-wrapper, #play-btn'); // Added generic classes
//                     if (playBtn) {
//                         const isVisible = await frame.evaluate(el => { const style = window.getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'; }, playBtn);
//                         if (isVisible) { await frame.evaluate(el => el.click(), playBtn); await new Promise(r => setTimeout(r, 3000)); isVideoPlaying = true; break; }
//                     }
//                 } catch (err) {}
//             }
//             if (!isVideoPlaying) await new Promise(r => setTimeout(r, 2000));
//             attempts++;
//         }

//         console.log('[*] Scanning for Exact Real Video Player...');
//         let targetFrame = null;
//         for (const frame of p.frames()) {
//             try { const isRealLiveStream = await frame.evaluate(() => { const vid = document.querySelector('video:not(#sport4u-video-overlay)'); return vid && vid.clientWidth > 50 && vid.clientHeight > 50; }); if (isRealLiveStream) { targetFrame = frame; break; } } catch (e) { }
//         }

//         await forcePlayerFullscreen(p);

//         await p.evaluate(() => {
//             setInterval(() => {
//                 try {
//                     let iframes = Array.from(document.querySelectorAll('iframe'));
//                     let mainIframe = iframes.find(ifr => ifr.style.width === '100vw' && ifr.style.height === '100vh');
//                     if (mainIframe) {
//                         iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                     }
//                 } catch (err) {}
//             }, 500); 
//         }).catch(() => {});

//         if(targetFrame) {
//             await targetFrame.evaluate((muteVideo) => {
//                 window.isStreamMuted = muteVideo; 
//                 setInterval(() => {
//                     try {
//                         const style = document.createElement('style');
//                         style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//                         document.head.appendChild(style);

//                         const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         let realVideo = null;

//                         mediaElements.forEach(media => { media.muted = window.isStreamMuted; media.volume = window.isStreamMuted ? 0.0 : 1.0; });
//                         if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//                         for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//                         if (!realVideo && videos.length > 0) realVideo = videos[0];

//                         if (realVideo) { 
//                             let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//                             playerWrap.style.setProperty('position', 'fixed', 'important');
//                             playerWrap.style.setProperty('top', '0px', 'important');
//                             playerWrap.style.setProperty('left', '0px', 'important');
//                             playerWrap.style.setProperty('width', '100vw', 'important');
//                             playerWrap.style.setProperty('height', '100vh', 'important');
//                             playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//                             playerWrap.style.setProperty('background-color', 'black', 'important');
//                             playerWrap.style.setProperty('opacity', '1', 'important');
//                             playerWrap.style.setProperty('visibility', 'visible', 'important');
//                             playerWrap.style.setProperty('display', 'block', 'important');
//                             if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//                             realVideo.style.setProperty('object-fit', 'contain', 'important');
//                         }
//                     } catch(err) {}
//                 }, 500); 
//             }, startMuted).catch(() => {});
//         }

//     } catch (e) { }

//     // FIX: Smart Unmute tab hi chalega jab YAML mein Audio ON ho
//     if (!startMuted && ENABLE_STREAM_AUDIO) { await triggerSmartUnmute(p); await new Promise(r => setTimeout(r, 1000)); }
    
//     // INJECT ALL OVERLAYS NOW
//     await applyAllOverlays(p);
// }

// async function checkPageStatus(p) {
//     if (!p) return { status: 'DEAD' };
    
//     // 🟢 Agar empty URL hai toh isko hamesha HEALTHY declare karo taake Watchdog page ko refresh ya reload na kare
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) {
//         return { status: 'HEALTHY', currentTime: Date.now() / 1000, decodedFrames: 1000 };
//     }

//     try {
//         // Saare iframes ko ek sath check karne ki logic (Parallel Promises)
//         const framePromises = p.frames().map(async (frame) => {
//             if (frame.isDetached()) return null;
//             try {
//                 return await Promise.race([
//                     frame.evaluate(() => {
//                         const bodyText = document.body ? document.body.innerText.toLowerCase() : "";
//                         if (bodyText.includes("stream error") || bodyText.includes("stream unavailable") || bodyText.includes("404") || bodyText.includes("domain is blocked") || bodyText.includes("error: forbidden")) {
//                             return { status: 'CRITICAL_ERROR' };
//                         }
                        
//                         // Video dhundne ki ninja technique
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         for (let v of videos) {
//                             if (v.clientWidth > 10 || !v.paused) {
//                                 let frames = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : (v.webkitDecodedFrameCount || 0);
//                                 return { status: 'HEALTHY', currentTime: v.currentTime, decodedFrames: frames };
//                             }
//                         }
//                         return null;
//                     }),
//                     new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 2000))
//                 ]);
//             } catch (err) { return null; }
//         });

//         const results = await Promise.all(framePromises);
        
//         // Agar kisi ek iframe mein bhi video mil gayi toh HEALTHY return kar do
//         for (let res of results) {
//             if (res && res.status === 'CRITICAL_ERROR') return res;
//             if (res && res.status === 'HEALTHY') return res;
//         }
        
//         return { status: 'LOADING_OR_DEAD' }; 
//     } catch (e) { return { status: 'DEAD' }; }
// }
// // =========================================================================================
// // 🔄 SINGLE-SYSTEM WATCHDOG
// // =========================================================================================
// async function startWatchdog() {
//     let lastTime = -1; 
//     let lastDecodedFrames = -1; 
//     let frozenTimestamp = Date.now();
//     let ticks = 0; let setupTime = Date.now(); 
//     let isWarmup = true; const WARMUP_MS = 15000; 
//     let strikes = 0; 
//     let streamStartTime = Date.now();

//     while (true) {
//         if (!browser || !browser.isConnected()) {
//             console.log('\n[🚨] BROWSER DISCONNECTED -> RESTARTING SYSTEM');
//             return; 
//         }

//         let currentUrlStr = urlList[currentUrlIndex].url;
//         let activeStatus = await checkPageStatus(page);

//         if (phaseEndTime && Date.now() >= phaseEndTime) {
//             if (currentPhaseIndex + 1 < phases.length) {
//                 console.log(`\n[⏰] PHASE TIME UP! Switching to Next Phase...`);
//                 currentPhaseIndex++; urlList = phases[currentPhaseIndex].urls; currentUrlIndex = 0;
//                 currentUrlStr = urlList[currentUrlIndex].url;
//                 phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//                 activeStatus.status = 'PHASE_CHANGE'; 
//             } else { phaseEndTime = null; }
//         }

//         if (activeStatus.status === 'DEAD' || activeStatus.status === 'CRITICAL_ERROR' || activeStatus.status === 'LOADING_OR_DEAD') {
//             strikes++;
//             if (strikes < 5) {
//                 console.log(`[⚠️] WARNING: Stream reported ${activeStatus.status} (Strike ${strikes}/5). Verifying...`);
//                 await new Promise(r => setTimeout(r, 2000));
//                 continue; 
//             } else {
//                 activeStatus.status = 'DEAD'; 
//             }
//         } else {
//             strikes = 0; 
//         }

//         if (activeStatus.status === 'HEALTHY' && !isWarmup) {
//             let elapsedMs = Date.now() - streamStartTime;
//             let isExempted = NO_REFRESH_DOMAINS.some(domain => currentUrlStr.includes(domain));
//             if (elapsedMs > FORCE_REFRESH_MS && !isExempted) { activeStatus.status = 'FORCE_REFRESH'; }
//         }

//         if (activeStatus.status === 'HEALTHY') {
//             let isTimeStuck = (lastTime !== -1 && activeStatus.currentTime === lastTime && lastDecodedFrames === activeStatus.decodedFrames);
            
//             if (isTimeStuck) {
//                 // 🛡️ PATIENCE BOOST: 20 seconds tak buffer/freeze bardasht karega!
//                 if (Date.now() - frozenTimestamp > 20000) { activeStatus.status = 'FROZEN'; }
//             } else {
//                 lastTime = activeStatus.currentTime; 
//                 lastDecodedFrames = activeStatus.decodedFrames; 
//                 frozenTimestamp = Date.now();
                
//                 await hideLoadingUI(page); 
//                 for (const frame of page.frames()) {
//                     try { 
//                         if (!frame.isDetached()) { 
//                             frame.evaluate((audioOn) => { 
//                                 window.isStreamMuted = !audioOn; 
//                                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(m => { m.muted = !audioOn; m.volume = audioOn ? 1.0 : 0.0; }); 
//                             }, ENABLE_STREAM_AUDIO).catch(()=>{}); 
//                         } 
//                     } catch(e) {}
//                 }
//             }
//         }

//         ticks++;
//         if (ticks === 1 || ticks % 15 === 0) {
//             console.log(`\n==================================================`);
//             console.log(`[💓] STREAM HEARTBEAT: Status is ${activeStatus.status} | Time: ${activeStatus.currentTime !== undefined ? activeStatus.currentTime.toFixed(1) + 's' : 'N/A'} | Frames: ${activeStatus.decodedFrames !== undefined ? activeStatus.decodedFrames : 'N/A'}`);
//             console.log(`[▶️] CURRENTLY LIVE   : Server [${currentUrlIndex}] -> ${currentUrlStr}`);
//             console.log(`==================================================\n`);
//         }

//         if (activeStatus.status === 'FROZEN' || activeStatus.status === 'DEAD' || activeStatus.status === 'FORCE_REFRESH' || activeStatus.status === 'PHASE_CHANGE') {
            
//             strikes = 0; 
            
//             if (isWarmup && (Date.now() - setupTime < WARMUP_MS)) { 
//                 console.log(`[⏳] Ignoring ${activeStatus.status} because stream is in WARM-UP phase.`);
//                 await new Promise(r => setTimeout(r, 2000)); continue; 
//             }

//             console.log(`\n[!] ❌ WATCHDOG ACTION: ${activeStatus.status}. RELOADING PAGE...`);
//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch (e) {}

//             if (activeStatus.status !== 'PHASE_CHANGE' && activeStatus.status !== 'FORCE_REFRESH') {
//                 currentUrlIndex = (currentUrlIndex + 1) % urlList.length;
//             }
            
//             currentUrlStr = urlList[currentUrlIndex].url;

//             try { 
//                 await page.goto('about:blank'); 
//                 await showLoadingUI(page, "SWITCHING SERVER", "Connecting to a new stream...");
//             } catch(e) {}
            
//             try {
//                 await page.goto(currentUrlStr, { waitUntil: 'domcontentloaded', timeout: 60000 });
//                 await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
                
//                 await initializeVideo(page, false); 
                
//                 const activeVisualReady = await waitForActiveVisualReady(page);
//                 if (activeVisualReady) await hideLoadingUI(page);
//             } catch(e) { console.log(`[❌] Navigation Failed. Retrying next tick.`); }
            
//             setupTime = Date.now(); isWarmup = true; streamStartTime = Date.now(); 
//             lastTime = -1; lastDecodedFrames = -1; frozenTimestamp = Date.now();

//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {}
//         } 
//         await new Promise(r => setTimeout(r, 2000)); 
//     }
// }

// async function startDirectStreaming() {
//     console.log(`[*] Starting OBS Studio...`); setupOBSConfig();
//     obsProcess = spawn('obs', ['--startstreaming', '--minimize-to-tray']);
    
//     obsProcess.stdout.on('data', (data) => console.log(`[OBS]: ${data.toString().trim()}`));
//     obsProcess.stderr.on('data', (data) => {
//         const msg = data.toString().trim(); if (msg.includes('error') || msg.includes('fail')) console.log(`[OBS Error]: ${msg}`);
//     });

//     if (ENABLE_BACKGROUND_AUDIO) {
//         const bgAudiosInput = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100';
//         const audioConfigs = bgAudiosInput.split(',').map(a => a.trim()).filter(a => a.length > 0);
        
//         for (let config of audioConfigs) {
//             let parts = config.split('::');
//             let audioFile = parts[0].trim();
//             let rawVolume = parts.length > 1 ? parts[1].trim() : '100';
            
//             let tempPath = path.join(process.cwd(), audioFile);
//             if (fs.existsSync(tempPath)) {
//                 let volNumber = parseInt(rawVolume, 10); if (isNaN(volNumber)) volNumber = 100;
//                 let ffplayVolume = volNumber / 100;
//                 let aProc = spawn('ffplay', ['-nodisp', '-loop', '0', '-loglevel', 'warning', '-af', `volume=${ffplayVolume}`, tempPath]);
//                 audioProcesses.push(aProc);
//                 console.log(`[🎵] Playing Background Audio: ${audioFile} at ${volNumber}% volume`);
//             } else {
//                 console.log(`[❌] Background Audio NOT found: ${audioFile}`);
//             }
//         }
//     }

//     console.log('[*] Waiting for OBS to initialize...');
//     await new Promise(r => setTimeout(r, 6000));

//     let isObsConnected = false;
//     for (let attempt = 1; attempt <= 15; attempt++) {
//         try {
//             await Promise.race([obs.connect('ws://127.0.0.1:4455', 'secret'), new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 3000))]);
//             isObsConnected = true; console.log('[+] OBS Connected!'); break;
//         } catch (e) { await new Promise(r => setTimeout(r, 2000)); }
//     }

//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch(e){} }

// browserArgs = [
//         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
//         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
//         /* 🚨 REMOVED: '--disable-web-security' (This was triggering the fake block) */
//         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
//         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
//         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2',
//         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
//         // 🟢 KING1 FIX: Force Chrome to use the default ALSA audio device (PulseAudio)
//         '--alsa-output-device=default'
//     ];
//     if (PROXY_ENGINE.includes('Cloudflare')) browserArgs.push('--proxy-server=socks5://127.0.0.1:40000');

//     browser = await createBrowserInstance(browserArgs); 
//     page = (await browser.pages())[0];

//     browser.on('targetcreated', async (target) => { if (target.type() === 'page') { const newPage = await target.page(); setTimeout(async () => { if (newPage && newPage !== page) { try { await newPage.close(); } catch(e) {} } }, 500); } });

//     await setupNetworkAdBlocker(page);
//     await applyPreloadFirewall(page);
//     await page.bringToFront(); 

//     try { await page.goto(urlList[currentUrlIndex].url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) {}
//     await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
//     await initializeVideo(page, false); 
    
//     const activeVisualReady = await waitForActiveVisualReady(page);
//     if (activeVisualReady) await hideLoadingUI(page); 
    
//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {} }

//     console.log(`\n[🎥] INITIAL CAPTURE STATUS: Ready to Broadcast`);
//     phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//     await startWatchdog();
// }

// async function mainLoop() {
//     await loadAllPictures(); // 🖼️ Pehle images net se download kar lo aur memory mein save kar lo
//     while (true) {
//         try { await startDirectStreaming(); } 
//         catch (error) {
//             console.error('\n[🚨] FATAL ENGINE ERROR:', error.message);
//             await cleanup();
//             await new Promise(r => setTimeout(r, 3000));
//         }
//     }
// }

// async function cleanup() {
//     try { await obs.disconnect(); } catch (e) { } 
//     if (browser) { try { await browser.close(); } catch(e) { } browser = null; }
//     if (obsProcess) { try { obsProcess.kill('SIGKILL'); } catch(e) { } obsProcess = null; }
//     if (audioProcesses && audioProcesses.length > 0) { audioProcesses.forEach(ap => { try { ap.kill('SIGKILL'); } catch(e) {} }); audioProcesses = []; }
//     try { execSync('pkill -9 obs || true', { stdio: 'ignore' }); execSync('pkill -9 chrome || true', { stdio: 'ignore' }); execSync('pkill -9 puppeteer || true', { stdio: 'ignore' }); execSync('pkill -9 ffplay || true', { stdio: 'ignore' }); } catch (e) { }
// }

// process.on('SIGINT', async () => { await cleanup(); process.exit(0); });

// const exactDurationMs = parseDurationToMs(process.env.CUSTOM_DURATION || 'None');
// if (exactDurationMs) { setTimeout(async () => { await cleanup(); process.exit(0); }, exactDurationMs); } 
// else {
//     // 🔄 SMART HANDOFF SYSTEM: Naya runner jaldi trigger hoga taake usko setup ka poora time mile
//     setTimeout(() => {
//         try {
//             const targetUrls = process.env.TARGET_URLS || 'https://sport4u.online'; 
//             const quality = process.env.STREAM_QUALITY || '110KBps (Balanced 480p)'; 
//             const server = process.env.SERVER_SELECTION || 'None';
//             const format = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
//             const blackOverlayStatus = process.env.ENABLE_BLACK_OVERLAY || 'OFF'; 
//             const blackOverlayOpacity = process.env.BLACK_OVERLAY_OPACITY || '100';
//             const streamAudioStatus = process.env.ENABLE_STREAM_AUDIO || 'ON';
//             const bgAudioStatus = process.env.ENABLE_BACKGROUND_AUDIO || 'ON'; 
//             const bgAudiosInputStatus = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100'; 
//             const picOverlayStatus = process.env.ENABLE_PIC_OVERLAY || 'OFF'; 
//             const textOverlayStatus = process.env.ENABLE_TEXT_OVERLAY || 'ON';
//             const videoOverlayStatus = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
//             const watermarkIconStatus = process.env.WATERMARK_ICON || 'Football ⚽';
//             const videoPositionStatus = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
//             const videoShowStatus = process.env.VIDEO_SHOW_TIME || '10';
//             const videoHideStatus = process.env.VIDEO_HIDE_TIME || '5';
//             const scoreboardMatchesStatus = process.env.SCOREBOARD_MATCHES || 'OFF';
            
//             console.log("[⏳] SMART HANDOFF: Triggering new GitHub Workflow in background...");
//             const cmd = `gh workflow run main.yml -f target_urls="${targetUrls}" -f youtube_stream_key="${YT_KEY}" -f facebook_stream_key="${FB_KEY}" -f stream_format="${format}" -f stream_quality="${quality}" -f server_selection="${server}" -f proxy_engine="${PROXY_ENGINE}" -f enable_black_overlay="${blackOverlayStatus}" -f black_overlay_opacity="${blackOverlayOpacity}" -f enable_stream_audio="${streamAudioStatus}" -f enable_background_audio="${bgAudioStatus}" -f enable_pic_overlay="${picOverlayStatus}" -f pic_urls="${PIC_URLS_INPUT}" -f enable_text_overlay="${textOverlayStatus}" -f watermark_icon="${watermarkIconStatus}" -f center_power_text="${CENTER_POWER_TEXT}" -f enable_video_overlay="${videoOverlayStatus}" -f video_overlay_position="${videoPositionStatus}" -f video_show_time="${videoShowStatus}" -f video_hide_time="${videoHideStatus}" -f background_audios="${bgAudiosInputStatus}" -f scoreboard_matches="${scoreboardMatchesStatus}" -f custom_duration="None"`;
//             execSync(cmd, { stdio: 'inherit' });
            
//             // 8 Minutes (480000ms) overlap time for new runner setup and OBS takeover
//             setTimeout(async () => { 
//                 console.log("[🔄] Handoff Time! Stopping old stream to let the new runner take over instantly.");
//                 await cleanup(); 
//                 process.exit(0); 
//             }, 480000); 
//         } catch (err) { }
//     }, 21000000); // Trigger at 5 hours 50 minutes (21000000ms)
// }

// mainLoop();


















// ============ yeh teek hai bas ooper yeh tiny holes k darknees or increses karty hai ==================



// const puppeteer = require('puppeteer-extra');
// const StealthPlugin = require('puppeteer-extra-plugin-stealth');
// puppeteer.use(StealthPlugin());

// const fs = require('fs');
// const path = require('path');
// const os = require('os');
// const { spawn, execSync } = require('child_process');
// const { OBSWebSocket } = require('obs-websocket-js'); 

// // =========================================================================================
// // 🛡️ GLOBAL CRASH PREVENTION SHIELD
// // =========================================================================================
// process.on('uncaughtException', (err) => {
//     console.error('\n========================================');
//     console.error('[💥] UNCAUGHT EXCEPTION');
//     console.error(err);
//     console.error('========================================\n');
// });

// process.on('unhandledRejection', (reason) => {
//     console.error('\n========================================');
//     console.error('[💥] UNHANDLED REJECTION');
//     console.error(reason);
//     console.error('========================================\n');
// });

// const obs = new OBSWebSocket(); 

// // =========================================================================================
// // ⏱️ BIG VARIABLE: FORCE AUTO-REFRESH TIME
// // =========================================================================================
// const FORCE_REFRESH_MINUTES = 9; 
// const FORCE_REFRESH_MS = FORCE_REFRESH_MINUTES * 60 * 1000;
// const NO_REFRESH_DOMAINS = ['youtube.com', 'facebook.com', 'streamed.pk', 'cricstreams.', 'sport4u.online', 'website-vercel-helper-d-jaja-3-2.vercel.app', 'websitestream.netlify.app'];

// // =========================================================================================
// // 🛠️ OUR CUSTOM OVERLAY ENV VARIABLES
// // =========================================================================================
// const selectedQuality = process.env.STREAM_QUALITY || 'Original (1080p Max)';
// const selectedFormat = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
// const ENABLE_BLACK_OVERLAY = process.env.ENABLE_BLACK_OVERLAY || 'OFF';
// const BLACK_OVERLAY_OPACITY = process.env.BLACK_OVERLAY_OPACITY || '100';
// const ENABLE_STREAM_AUDIO = process.env.ENABLE_STREAM_AUDIO !== 'OFF';
// const ENABLE_BACKGROUND_AUDIO = process.env.ENABLE_BACKGROUND_AUDIO === 'ON'; 
// const ENABLE_PIC_OVERLAY = process.env.ENABLE_PIC_OVERLAY === 'ON';
// const ENABLE_TEXT_OVERLAY = process.env.ENABLE_TEXT_OVERLAY === 'ON';
// const VIDEO_OVERLAY_MODE = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
// const VIDEO_OVERLAY_POSITION = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
// const VIDEO_SHOW_TIME = parseInt(process.env.VIDEO_SHOW_TIME) || 10;
// const VIDEO_HIDE_TIME = parseInt(process.env.VIDEO_HIDE_TIME) || 5;

// const WATERMARK_ICON_INPUT = process.env.WATERMARK_ICON || 'Football ⚽';
// const CENTER_POWER_TEXT = process.env.CENTER_POWER_TEXT || 'None';
// let MATCH_ICON = '⚽';
// if (WATERMARK_ICON_INPUT.includes('Cricket')) MATCH_ICON = '🏏';
// else if (WATERMARK_ICON_INPUT.includes('Both')) MATCH_ICON = '⚽ 🏏';

// const SERVER_SELECTION = process.env.SERVER_SELECTION || 'None';
// const PROXY_ENGINE = process.env.PROXY_ENGINE || 'Cloudflare WARP (Recommended)';

// const YT_KEY = process.env.YOUTUBE_KEY || '';
// const FB_KEY = process.env.FACEBOOK_KEY || '';
// const PIC_URLS_INPUT = process.env.PIC_URLS || '';

// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH UEFA NATIONS LEAGUE)
// // =========================================================================================
// // const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// // const TEAM_DB = {
// //     // --- UEFA NATIONS LEAGUE A GROUPS ---
// //     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' },
// //     3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
// //     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
// //     7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
// //     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' },
// //     11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
// //     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' },
// //     15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

// //     // --- OTHER TOP COUNTRIES ---
// //     21: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 22: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
// //     23: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 24: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
// //     25: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 26: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
// //     27: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 28: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
// //     29: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 30: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

// //     // --- CLUBS (Original Wikimedia SVGs - No Size Errors) ---
// //     51: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
// //     52: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
// //     53: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
// //     54: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
// //     55: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
// //     56: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
// //     57: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
// //     58: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
// //     59: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
// //     60: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
// //     61: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' }
// // };


// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH ALL UEFA LEAGUES A, B, C, D)
// // =========================================================================================
// const SCOREBOARD_LEAGUE = process.env.SCOREBOARD_LEAGUE || 'OFF';
// const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// const TEAM_DB = {
//     // --- UEFA LEAGUE A ---
//     // Group A1
//     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' }, 3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
//     // Group A2
//     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' }, 7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
//     // Group A3
//     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' }, 11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
//     // Group A4
//     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' }, 15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

//     // --- UEFA LEAGUE B ---
//     // Group B1
//     17: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 18: { name: 'Switzerland', flag: 'https://flagcdn.com/w40/ch.png' }, 19: { name: 'Slovenia', flag: 'https://flagcdn.com/w40/si.png' }, 20: { name: 'North Macedonia', flag: 'https://flagcdn.com/w40/mk.png' },
//     // Group B2
//     21: { name: 'Hungary', flag: 'https://flagcdn.com/w40/hu.png' }, 22: { name: 'Ukraine', flag: 'https://flagcdn.com/w40/ua.png' }, 23: { name: 'Georgia', flag: 'https://flagcdn.com/w40/ge.png' }, 24: { name: 'Northern Ireland', flag: 'https://flagcdn.com/w40/gb-nir.png' },
//     // Group B3
//     25: { name: 'Israel', flag: 'https://flagcdn.com/w40/il.png' }, 26: { name: 'Austria', flag: 'https://flagcdn.com/w40/at.png' }, 27: { name: 'Republic of Ireland', flag: 'https://flagcdn.com/w40/ie.png' }, 28: { name: 'Kosovo', flag: 'https://flagcdn.com/w40/xk.png' },
//     // Group B4
//     29: { name: 'Poland', flag: 'https://flagcdn.com/w40/pl.png' }, 30: { name: 'Bosnia and Herzegovina', flag: 'https://flagcdn.com/w40/ba.png' }, 31: { name: 'Romania', flag: 'https://flagcdn.com/w40/ro.png' }, 32: { name: 'Sweden', flag: 'https://flagcdn.com/w40/se.png' },

//     // --- UEFA LEAGUE C ---
//     // Group C1
//     33: { name: 'Albania', flag: 'https://flagcdn.com/w40/al.png' }, 34: { name: 'Finland', flag: 'https://flagcdn.com/w40/fi.png' }, 35: { name: 'Belarus', flag: 'https://flagcdn.com/w40/by.png' }, 36: { name: 'San Marino', flag: 'https://flagcdn.com/w40/sm.png' },
//     // Group C2
//     37: { name: 'Montenegro', flag: 'https://flagcdn.com/w40/me.png' }, 38: { name: 'Armenia', flag: 'https://flagcdn.com/w40/am.png' }, 39: { name: 'Cyprus', flag: 'https://flagcdn.com/w40/cy.png' }, 40: { name: 'Latvia', flag: 'https://flagcdn.com/w40/lv.png' },
//     // Group C3
//     41: { name: 'Kazakhstan', flag: 'https://flagcdn.com/w40/kz.png' }, 42: { name: 'Slovakia', flag: 'https://flagcdn.com/w40/sk.png' }, 43: { name: 'Faroe Islands', flag: 'https://flagcdn.com/w40/fo.png' }, 44: { name: 'Moldova', flag: 'https://flagcdn.com/w40/md.png' },
//     // Group C4
//     45: { name: 'Iceland', flag: 'https://flagcdn.com/w40/is.png' }, 46: { name: 'Bulgaria', flag: 'https://flagcdn.com/w40/bg.png' }, 47: { name: 'Estonia', flag: 'https://flagcdn.com/w40/ee.png' }, 48: { name: 'Luxembourg', flag: 'https://flagcdn.com/w40/lu.png' },

//     // --- UEFA LEAGUE D ---
//     // Group D1
//     49: { name: 'Malta', flag: 'https://flagcdn.com/w40/mt.png' }, 50: { name: 'Gibraltar', flag: 'https://flagcdn.com/w40/gi.png' }, 51: { name: 'Andorra', flag: 'https://flagcdn.com/w40/ad.png' },
//     // Group D2
//     52: { name: 'Lithuania', flag: 'https://flagcdn.com/w40/lt.png' }, 53: { name: 'Azerbaijan', flag: 'https://flagcdn.com/w40/az.png' }, 54: { name: 'Liechtenstein', flag: 'https://flagcdn.com/w40/li.png' },

//     // --- OTHER TOP COUNTRIES ---
//     61: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 62: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
//     63: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 64: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
//     65: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 66: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
//     67: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 68: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
//     69: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 70: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

//     // --- CLUBS ---
//     81: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
//     82: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     83: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     84: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     85: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
//     86: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     87: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     88: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
//     89: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     90: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
//     91: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' },




// // --- PREMIER LEAGUE ---
//     101: { name: 'AFC Bournemouth', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     102: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     103: { name: 'Aston Villa', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     104: { name: 'Brentford', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     105: { name: 'Brighton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     106: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     107: { name: 'Coventry City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     108: { name: 'Crystal Palace', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     109: { name: 'Everton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     110: { name: 'Fulham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     111: { name: 'Hull City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     112: { name: 'Ipswich Town', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     113: { name: 'Leeds United', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     114: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' }, 
//     115: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     116: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     117: { name: 'Newcastle', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     118: { name: 'Nott\'m Forest', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     119: { name: 'Sunderland', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     120: { name: 'Tottenham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LALIGA ---
//     121: { name: 'Athletic Club', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     122: { name: 'Atletico Madrid', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     123: { name: 'CA Osasuna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     124: { name: 'Deportivo Alaves', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     125: { name: 'Elche CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     126: { name: 'FC Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     127: { name: 'Getafe CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     128: { name: 'Levante UD', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     129: { name: 'Malaga CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     130: { name: 'Rayo Vallecano', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     131: { name: 'RC Celta', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     132: { name: 'Deportivo La Coruna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     133: { name: 'Espanyol', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     134: { name: 'Real Betis', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     135: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' },
//     136: { name: 'Racing Santander', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     137: { name: 'Real Sociedad', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     138: { name: 'Sevilla FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     139: { name: 'Valencia CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     140: { name: 'Villarreal CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- BUNDESLIGA ---
//     141: { name: 'FC Koln', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     142: { name: 'Union Berlin', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     143: { name: 'Mainz 05', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     144: { name: 'Bayer Leverkusen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     145: { name: 'Borussia Dortmund', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     146: { name: 'M\'gladbach', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     147: { name: 'Eintracht Frankfurt', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     148: { name: 'FC Augsburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     149: { name: 'FC Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' },
//     150: { name: 'Schalke 04', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     151: { name: 'Hamburger SV', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     152: { name: 'RB Leipzig', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     153: { name: 'SC Freiburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     154: { name: 'SC Paderborn', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     155: { name: 'SV Elversberg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     156: { name: 'Werder Bremen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     157: { name: 'TSG Hoffenheim', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     158: { name: 'VfB Stuttgart', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LIGUE 1 ---
//     159: { name: 'AJ Auxerre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     160: { name: 'Angers SCO', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     161: { name: 'AS Monaco', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     162: { name: 'ES Troyes', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     163: { name: 'FC Lorient', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     164: { name: 'Le Havre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     165: { name: 'Le Mans', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     166: { name: 'LOSC Lille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     167: { name: 'OGC Nice', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     168: { name: 'Marseille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     169: { name: 'Lyon', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     170: { name: 'Paris FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     171: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     172: { name: 'RC Lens', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     173: { name: 'Strasbourg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     174: { name: 'Stade Brestois', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     175: { name: 'Stade Rennais', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     176: { name: 'Toulouse FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- CRICKET (OFFICIAL COUNTRY FLAGS) ---
//     201: { name: 'Afghanistan', flag: 'https://flagcdn.com/w40/af.png' }, 202: { name: 'Australia', flag: 'https://flagcdn.com/w40/au.png' },
//     203: { name: 'Bangladesh', flag: 'https://flagcdn.com/w40/bd.png' }, 204: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' },
//     205: { name: 'India', flag: 'https://flagcdn.com/w40/in.png' }, 206: { name: 'Ireland', flag: 'https://flagcdn.com/w40/ie.png' },
//     207: { name: 'New Zealand', flag: 'https://flagcdn.com/w40/nz.png' }, 208: { name: 'Pakistan', flag: 'https://flagcdn.com/w40/pk.png' },
//     209: { name: 'South Africa', flag: 'https://flagcdn.com/w40/za.png' }, 210: { name: 'Sri Lanka', flag: 'https://flagcdn.com/w40/lk.png' },
//     211: { name: 'West Indies', flag: 'https://flagcdn.com/w40/jm.png' }, 212: { name: 'Zimbabwe', flag: 'https://flagcdn.com/w40/zw.png' },
//     213: { name: 'Canada', flag: 'https://flagcdn.com/w40/ca.png' }, 214: { name: 'Namibia', flag: 'https://flagcdn.com/w40/na.png' },
//     215: { name: 'Nepal', flag: 'https://flagcdn.com/w40/np.png' }, 216: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
//     217: { name: 'Oman', flag: 'https://flagcdn.com/w40/om.png' }, 218: { name: 'Papua New Guinea', flag: 'https://flagcdn.com/w40/pg.png' },
//     219: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 220: { name: 'UAE', flag: 'https://flagcdn.com/w40/ae.png' },
//     221: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }
// };


// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)

// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)
// // =========================================================================================
// let picSequenceData = []; // Ab sirf string nahi, objects save honge { src, duration }

// async function loadAllPictures() {
//     if (!ENABLE_PIC_OVERLAY) return;
//     picSequenceData = [];
    
//     // 1. Local Images (2 Seconds = 2000ms)
//     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
//     let seqIndex = 1;
//     while(true) {
//         let found = false;
//         for (let ext of possiblePicExts) {
//             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
//             if (fs.existsSync(tempPath)) {
//                 let extName = ext.replace('.', '');
//                 if (extName === 'jpg') extName = 'jpeg';
//                 const base64Data = fs.readFileSync(tempPath).toString('base64');
//                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
//                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
//                 found = true;
//                 break;
//             }
//         }
//         if (!found) break; 
//         seqIndex++;
//     }

//     // 2. URL Images Download (1 Second = 1000ms)
//     const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.startsWith('http'));
//     for (let i = 0; i < urls.length; i++) {
//         try {
//             console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
//             const resp = await fetch(urls[i]);
//             const arrayBuffer = await resp.arrayBuffer();
//             const base64Data = Buffer.from(arrayBuffer).toString('base64');
//             const contentType = resp.headers.get('content-type') || 'image/jpeg';
//             picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
//             console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
//         } catch(e) {
//             console.log(`[❌] Failed to download URL Pic ${i+1}: ${urls[i]}`);
//         }
//     }
// }


// // async function loadAllPictures() {
// //     if (!ENABLE_PIC_OVERLAY) return;
// //     picSequenceData = [];
    
// //     // 1. Local Images (2 Seconds = 2000ms)
// //     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
// //     let seqIndex = 1;
// //     while(true) {
// //         let found = false;
// //         for (let ext of possiblePicExts) {
// //             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
// //             if (fs.existsSync(tempPath)) {
// //                 let extName = ext.replace('.', '');
// //                 if (extName === 'jpg') extName = 'jpeg';
// //                 const base64Data = fs.readFileSync(tempPath).toString('base64');
// //                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
// //                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
// //                 found = true;
// //                 break;
// //             }
// //         }
// //         if (!found) break; 
// //         seqIndex++;
// //     }

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     // const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.length > 0);

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     const urls = PIC_URLS_INPUT.split('::').map(u => u.trim()).filter(u => u.length > 0);
    
// //     for (let i = 0; i < urls.length; i++) {
// //         try {
// //             if (urls[i].startsWith('data:image')) {
// //                 // Agar input pehle se Base64 hai, toh seedha add kar do (Download ki zaroorat nahi)
// //                 picSequenceData.push({ src: urls[i], duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded Base64 Pic ${i+1} (1s)`);
                
// //             } else if (urls[i].startsWith('http')) {
// //                 // Agar normal URL hai, toh fetch karke Base64 banalo
// //                 console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
// //                 const resp = await fetch(urls[i]);
// //                 const arrayBuffer = await resp.arrayBuffer();
// //                 const base64Data = Buffer.from(arrayBuffer).toString('base64');
// //                 const contentType = resp.headers.get('content-type') || 'image/jpeg';
                
// //                 picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
// //             }
// //         } catch(e) {
// //             console.log(`[❌] Failed to process Pic ${i+1}`);
// //         }
// //     }
// // }


// // =========================================================================================
// // 🎬 VIDEO OVERLAY PRELOAD (Base64)
// // =========================================================================================
// let videoOverlayBase64 = null;
// if (VIDEO_OVERLAY_MODE !== 'OFF') {
//     const videoOverlayPath = path.join(process.cwd(), 'video', 'video1.mp4'); 
//     if (fs.existsSync(videoOverlayPath)) {
//         const base64Data = fs.readFileSync(videoOverlayPath).toString('base64');
//         videoOverlayBase64 = `data:video/mp4;base64,${base64Data}`;
//         console.log(`[🎬] Found Video Overlay: video1.mp4 loaded into memory successfully.`);
//     } else {
//         console.log(`[🎬] Video Overlay NOT found. Skipping video overlay function.`);
//     }
// }

// let RES_W = 1920, RES_H = 1080, BITRATE = 5000;
// if (selectedQuality === '360p') { RES_W = 640; RES_H = 360; BITRATE = 800; }
// else if (selectedQuality === '480p') { RES_W = 854; RES_H = 480; BITRATE = 1500; }
// else if (selectedQuality === '720p') { RES_W = 1280; RES_H = 720; BITRATE = 3000; }
// else if (selectedQuality === '1080p') { RES_W = 1920; RES_H = 1080; BITRATE = 4500; }

// if (selectedFormat.includes('Shorts')) { let temp = RES_W; RES_W = RES_H; RES_H = temp; }
// console.log(`[🚀] Smart Engine Locked to: ${RES_W}x${RES_H} @ ${BITRATE}kbps`);

// // =========================================================================================
// // 🔄 DYNAMIC URL PARSER & PHASE SCHEDULER
// // =========================================================================================
// function parseDurationToMs(str) {
//     if (!str || str.toLowerCase() === 'none') return null;
//     let ms = 0; const hMatch = str.match(/(\d+)\s*h/i); const mMatch = str.match(/(\d+)\s*m/i);
//     if (hMatch) ms += parseInt(hMatch[1]) * 60 * 60 * 1000;
//     if (mMatch) ms += parseInt(mMatch[1]) * 60 * 1000;
//     return ms > 0 ? ms : null;
// }

// let rawUrls = (process.env.TARGET_URLS || '').trim();
// let IS_EMPTY_URL = false; // 🟢 Naya flag

// // Agar input empty hai ya kisi ne "None" likha hai
// if (rawUrls === '' || rawUrls.toLowerCase() === 'none') {
//     rawUrls = 'about:blank::None'; // Black blank page set karega
//     IS_EMPTY_URL = true; // 🟢 Flag ON kar diya
// }

// let phases = [];
// rawUrls.split('|').forEach(phaseStr => {
//     let parts = phaseStr.split('::');
//     let urlsPart = parts[0].trim();
//     let durationPart = parts.length > 1 ? parts[1].trim() : 'None';
    
//     let phaseUrls = urlsPart.split(',').map(u => {
//     let trimmed = u.trim();
//     let hangThreshold = 8000; 
//     if (trimmed.startsWith('!')) { hangThreshold = 20000; trimmed = trimmed.substring(1); }
//     // 🟢 UPDATE: Agar 'about:blank' hai toh uske aage https:// mat lagao
//     if (!trimmed.startsWith('http') && trimmed !== 'about:blank') trimmed = 'https://' + trimmed;
//     return { url: trimmed, hangTime: hangThreshold };
// }).filter(u => u.url !== 'https://');
    
//     if (phaseUrls.length > 0) {
//         phases.push({ urls: phaseUrls, durationStr: durationPart, durationMs: parseDurationToMs(durationPart) });
//     }
// });

// if (phases.length === 0) {
//     phases.push({ urls: [{ url: 'https://dadocric.st/player.php?id=starsp3&v=m', hangTime: 8000 }], durationStr: 'None', durationMs: null });
// }

// let currentPhaseIndex = 0;
// let urlList = phases[currentPhaseIndex].urls;
// let currentUrlIndex = 0;
// let phaseEndTime = null;

// console.log(`\n[📅] TOTAL SCHEDULED MATCHES/PHASES: ${phases.length}`);
// phases.forEach((p, i) => console.log(`  -> Phase ${i + 1}: ${p.urls.length} URLs | Duration: ${p.durationStr}`));

// // Single System Variables
// let browserArgs = []; 
// let browser = null; 
// let page = null;
// let obsProcess = null; let audioProcesses = [];

// async function createBrowserInstance(args) {
//     return await puppeteer.launch({
//         headless: false, 
//         defaultViewport: { width: RES_W, height: RES_H },
//         ignoreDefaultArgs: ['--enable-automation'], 
//         args: args
//     });
// }

// // =========================================================================================
// // 🛡️ OVERLAYS (Restored to Original)
// // =========================================================================================
// async function injectBlackOverlay(page) {
//     if (!page || ENABLE_BLACK_OVERLAY === 'OFF') return;
//     try {
//         await page.evaluate((overlayMode, opacityVal) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-black-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-black-overlay';
//                         let opDecimal = parseInt(opacityVal) / 100;
//                         let baseCss = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; pointer-events: none !important; z-index: 2147483646 !important; opacity: ${opDecimal} !important;`;
                        
//                         if (overlayMode.includes('Borders')) {
//                             container.style.cssText = baseCss;
//                             const topBlock = document.createElement('div'); topBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 40% !important; background-color: #000000 !important;`;
//                             const bottomBlock = document.createElement('div'); bottomBlock.style.cssText = `position: absolute !important; bottom: 0 !important; left: 0 !important; width: 100% !important; height: 30% !important; background-color: #000000 !important;`;
//                             const leftBlock = document.createElement('div'); leftBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 20% !important; height: 100% !important; background-color: #000000 !important;`;
//                             const rightBlock = document.createElement('div'); rightBlock.style.cssText = `position: absolute !important; top: 0 !important; right: 0 !important; width: 40% !important; height: 100% !important; background-color: #000000 !important;`;
//                             container.appendChild(topBlock); container.appendChild(bottomBlock); container.appendChild(leftBlock); container.appendChild(rightBlock);
//                         } else if (overlayMode.includes('Full Black')) { container.style.cssText = baseCss + `background-color: #000000 !important;`; } 
//                         else if (overlayMode.includes('Tiny Holes')) { container.style.cssText = baseCss + `background-image: radial-gradient(circle, transparent 1px, #000000 1.5px) !important; background-size: 6px 6px !important; background-color: transparent !important;`; }
//                         let target = document.body || document.documentElement; if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, ENABLE_BLACK_OVERLAY, BLACK_OVERLAY_OPACITY);
//     } catch (e) {}
// }

// async function injectOfficialWatermark(page) {
//      if (!page || !ENABLE_TEXT_OVERLAY) return;
//      try {
//         await page.evaluate((icon, powerText) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-watermark')) {
//                         const overlay = document.createElement('div'); overlay.id = 'sport4u-watermark';

//                         let powerTextHTML = '';
//                         if (powerText && powerText.toLowerCase() !== 'none' && powerText.trim() !== '') {
//                             powerTextHTML = `
//                                 <div style="
//                                     display: inline-block;
//                                     font-size: 5.5vmin; 
//                                     font-weight: 900; 
//                                     text-transform: uppercase;
//                                     letter-spacing: 3px;
//                                     margin-bottom: 2vh;
//                                     padding: 1.2vh 4vw;
//                                     border-radius: 12px;
//                                     color: #ffffff; /* Solid White Text for 100% visibility */
//                                     text-shadow: 2px 2px 4px rgba(0,0,0,1), 0 0 15px rgba(255,255,255,0.6);
//                                     /* Box ka background jo color change karega */
//                                     background: linear-gradient(90deg, rgba(229, 9, 20, 0.85), rgba(255, 115, 0, 0.85), rgba(122, 0, 255, 0.85), rgba(229, 9, 20, 0.85));
//                                     background-size: 200% auto;
//                                     border: 2px solid rgba(255, 255, 255, 0.5);
//                                     box-shadow: 0 10px 25px rgba(0, 0, 0, 0.9), 0 0 25px rgba(255, 115, 0, 0.6);
//                                     animation: bgBoxShift 3s linear infinite, floatPulse 4s ease-in-out infinite;
//                                 ">
//                                     ${powerText}
//                                 </div>
//                             `;
//                         }

//                         overlay.innerHTML = `
//                             <div style="
//                                 font-size: 3.5vmin; 
//                                 margin-top: 2vh; 
//                                 color: #dddddd; 
//                                 text-shadow: 1px 1px 2px #000; 
//                                 text-align: center;
//                                 padding: 3vh;
//                                 border-radius: 15px;
//                                 background: linear-gradient(270deg, #1a0b1c, #0d1a26, #1c110a, #0a1c13, #1c0a0a);
//                                 background-size: 800% 800%;
//                                 animation: moveBg 12s ease infinite, colorShift 120s linear infinite;
//                             ">
//                                 ${powerTextHTML}

//                                 <div style="font-weight: bold; margin-bottom: 1vh;">Guys, please support me ❤️🙏</div>
//                                 <div style="font-size: 2.8vmin; color: #ffffff; font-style: italic; opacity: 0.95;">
//                                     "Before you skip this video, please check the pinned comment... Without it, my hard work feels incomplete. 😢👇"
//                                 </div>
                                
//                                 <div style="
//                                     display: flex;
//                                     justify-content: flex-end;
//                                     padding-right: 4%;
//                                     margin-top: 1.6vh;
//                                 ">
//                                     <div style="
//                                         display: inline-flex;
//                                         align-items: center;
//                                         gap: 6px;
//                                         background: linear-gradient(180deg, #0f3d29 0%, #061f14 100%);
//                                         border: 1.5px solid #d4af37;
//                                         color: #f3d478;
//                                         font-family: 'Georgia', serif;
//                                         font-weight: 700;
//                                         font-size: 2vmin;
//                                         letter-spacing: 1px;
//                                         padding: 0.5vh 2.2vw;
//                                         border-radius: 50px;
//                                         box-shadow: 0 4px 14px rgba(0, 0, 0, 0.7), 0 0 12px rgba(46, 204, 113, 0.25);
//                                     ">
//                                         TRUSTED & VERIFIED <span style="color: #4ade80; font-family: sans-serif; font-weight: 900;">✔</span>
//                                     </div>
//                                 </div>
//                             </div>

//                             <style>
//                                 @keyframes moveBg { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
//                                 @keyframes colorShift { 0% { filter: hue-rotate(0deg); } 100% { filter: hue-rotate(3600deg); } }
                                
//                                 /* Box Background Animation */
//                                 @keyframes bgBoxShift { to { background-position: 200% center; } }
                                
//                                 /* Floating and Pulsing Animation */
//                                 @keyframes floatPulse { 
//                                     0%, 100% { transform: translateY(0px) scale(1); box-shadow: 0 10px 25px rgba(0,0,0,0.9), 0 0 25px rgba(255, 115, 0, 0.6); } 
//                                     50% { transform: translateY(-8px) scale(1.03); box-shadow: 0 15px 35px rgba(0,0,0,1), 0 0 40px rgba(122, 0, 255, 0.8); } 
//                                 }
//                             </style>
//                         `;
                        
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important; background-color: rgba(0, 0, 0, 0.70) !important; color: #ffffff !important; padding: 1vh 2vw !important; font-family: 'Segoe UI', Arial, sans-serif !important; font-size: 4vmin !important; font-weight: bold !important; text-align: center !important; border-top: 0.3vmin solid #e50914 !important; border-bottom: 0.3vmin solid #e50914 !important; width: 100vw !important; height: auto !important; max-height: none !important; overflow: visible !important; box-sizing: border-box !important; display: flex !important; flex-direction: column !important; justify-content: flex-start !important; align-items: center !important; pointer-events: none !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, MATCH_ICON, CENTER_POWER_TEXT); 
//     } catch (e) {}
// }

// async function injectRandomPicOverlay(page) {
//     if (!page || !ENABLE_PIC_OVERLAY || picSequenceData.length === 0) return;
//     try {
//         await page.evaluate((picArray) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-random-pic')) {
//                         const overlay = document.createElement('img'); overlay.id = 'sport4u-random-pic';
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; object-fit: contain !important; z-index: 2147483647 !important; pointer-events: none !important; display: none !important; background-color: transparent !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
                        
//                         function triggerRandomShow() {
//                             if (!document.getElementById('sport4u-random-pic')) return; 
//                             const nextShowDelay = Math.floor(Math.random() * (15000 - 5000 + 1)) + 5000;
//                             setTimeout(() => {
//                                 const img = document.getElementById('sport4u-random-pic');
//                                 if (img) {
//                                     img.style.setProperty('display', 'block', 'important');
//                                     let currentSeqIndex = 0; 
//                                     img.src = picArray[currentSeqIndex].src; 
                                    
//                                     function showNext() {
//                                         currentSeqIndex++;
//                                         if(currentSeqIndex >= picArray.length) { 
//                                             img.style.setProperty('display', 'none', 'important'); 
//                                             triggerRandomShow(); 
//                                         } else { 
//                                             img.src = picArray[currentSeqIndex].src; 
//                                             setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                         }
//                                     }
//                                     setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                 }
//                             }, nextShowDelay);
//                         }
//                         triggerRandomShow();
//                     }
//                 } catch(e) {}
//             }, 2000); 
//         }, picSequenceData);
//     } catch (e) {}
// }

// async function injectVideoOverlay(page) {
//     if (!page || !videoOverlayBase64 || VIDEO_OVERLAY_MODE === 'OFF') return;
//     try {
//         await page.evaluate((base64Video, mode, position, showSecs, hideSecs) => {
//             let videoState = 'waiting'; 
//             let secondsCounter = 0;
//             setInterval(() => {
//                 try {
//                     let vid = document.getElementById('sport4u-video-overlay');
//                     if (!vid) {
//                         vid = document.createElement('video');
//                         vid.id = 'sport4u-video-overlay'; vid.src = base64Video; vid.muted = true; vid.playsInline = true; vid.loop = true;
                        
//                         // Smart Positioning System
//                         let posCss = '';
//                         if (position === 'Top Left') posCss = 'top: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Top Right') posCss = 'top: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Top Center') posCss = 'top: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
//                         else if (position === 'Middle Center') posCss = 'top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;';
//                         else if (position === 'Bottom Left') posCss = 'bottom: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Bottom Right') posCss = 'bottom: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Bottom Center') posCss = 'bottom: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
                        
//                         vid.style.cssText = `position: fixed !important; width: 25vw !important; z-index: 2147483648 !important; pointer-events: none !important; background-color: transparent !important; transition: opacity 1s ease-in-out !important; border-radius: 12px !important; box-shadow: 0px 10px 30px rgba(0,0,0,0.8) !important; opacity: 0 !important; ${posCss}`;
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(vid);
                        
//                         if (mode.includes('Always ON')) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.play().catch(()=>{}); 
//                         }
//                         videoState = 'waiting'; secondsCounter = 0;
//                     }
//                     if (mode.includes('Always ON')) { if (vid.paused) vid.play().catch(()=>{}); return; }
                    
//                     if (videoState === 'waiting') {
//                         secondsCounter++;
//                         if (secondsCounter >= hideSecs) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.currentTime = 0; 
//                             vid.play().catch(()=>{}); 
//                             videoState = 'playing'; 
//                             secondsCounter = 0; 
//                         }
//                     } else if (videoState === 'playing') {
//                         secondsCounter++;
//                         if (secondsCounter >= showSecs) { 
//                             vid.style.setProperty('opacity', '0', 'important'); 
//                             vid.pause(); 
//                             videoState = 'waiting'; 
//                             secondsCounter = 0; 
//                         }
//                     }
//                 } catch(e) {}
//             }, 1000); 
// }, videoOverlayBase64, VIDEO_OVERLAY_MODE, VIDEO_OVERLAY_POSITION, VIDEO_SHOW_TIME, VIDEO_HIDE_TIME);
//     } catch (e) {}
// }

// async function injectScoreboardOverlay(page) {
//     if (!page || SCOREBOARD_MATCHES === 'OFF' || SCOREBOARD_MATCHES.trim() === '') return;
//     try {
//         await page.evaluate((matchesStr, teamDB) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-scoreboard-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-scoreboard-overlay';
                        
//                         // Bottom 30% Fixed Container
//                         container.style.cssText = `position: fixed !important; bottom: 0 !important; left: 0 !important; width: 100vw !important; height: 35vh !important; pointer-events: none !important; z-index: 2147483648 !important; background: rgba(0, 0, 0, 0.75) !important; padding: 1.5vh 2vw !important; box-sizing: border-box !important; border-top: 2px solid #e50914 !important; display: flex !important; flex-direction: column !important; flex-wrap: wrap !important; align-content: flex-start !important; gap: 0.5vh 3vw !important;`;

//                         // Pura text pehle '|' se todain taake Leagues alag ho jayein
//                         let leagueGroups = matchesStr.split('|').map(g => g.trim()).filter(g => g.length > 0);

//                         leagueGroups.forEach((group) => {
//                             // Har group ko '=' se todain taake League Name aur Matches alag hon
//                             let parts = group.split('=');
//                             let leagueName = parts.length > 1 ? parts[0].trim() : '';
//                             let matchData = parts.length > 1 ? parts[1].trim() : parts[0].trim();

//                             // 🏆 Agar League ka naam hai, toh pehle uska title render karein
//                             if (leagueName) {
//                                 const headerRow = document.createElement('div');
//                                 headerRow.style.cssText = `width: max-content; color: #ffcc00; font-size: 3vmin; font-weight: 900; font-family: 'Segoe UI', Arial, sans-serif; text-transform: uppercase; letter-spacing: 1px; margin-top: 1vh; margin-bottom: 0.5vh; text-shadow: 1px 1px 2px rgba(0,0,0,0.8); border-bottom: 1px solid rgba(255, 204, 0, 0.5); padding-bottom: 0.2vh;`;
//                                 headerRow.innerText = leagueName;
//                                 container.appendChild(headerRow);
//                             }

//                             // Ab Matches ko '&' se todain aur render karein
//                             let matches = matchData.split('&').map(m => m.trim()).filter(m => m.length > 0);
                            
//                             matches.forEach((matchStr) => {
//                                 let teamParts = matchStr.split(',').map(p => p.trim());
//                                 let t1Id = teamParts[0]; 
//                                 let t2Id = teamParts[1];

//                                 let defaultImg = 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg';
//                                 let t1 = teamDB[t1Id] || { name: 'Team ' + t1Id, flag: defaultImg };
//                                 let t2 = teamDB[t2Id] || { name: 'Team ' + t2Id, flag: defaultImg };

//                                 const row = document.createElement('div');
//                                 row.style.cssText = `display: flex; justify-content: space-between; align-items: center; background: rgba(230, 235, 230, 0.95); border-radius: 4px; padding: 0.5vh 1.5vw; box-shadow: 0 2px 4px rgba(0,0,0,0.5); width: max-content; min-width: 32vw; max-height: 4vh; overflow: hidden; margin-bottom: 0.5vh;`;

//                                 row.innerHTML = `
//                                     <div style="display: flex; align-items: center; justify-content: flex-end; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         ${t1.name} 
//                                         <img src="${t1.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-left: 1vw;">
//                                     </div>
//                                     <div style="padding: 0 1.5vw; font-size: 3vmin; font-weight: 900; color: #333; font-family: 'Courier New', monospace;">
//                                         -
//                                     </div>
//                                     <div style="display: flex; align-items: center; justify-content: flex-start; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         <img src="${t2.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-right: 1vw;"> 
//                                         ${t2.name}
//                                     </div>
//                                 `;
//                                 container.appendChild(row);
//                             });
//                         });

//                         let target = document.body || document.documentElement;
//                         if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 2000);
//         }, SCOREBOARD_MATCHES, TEAM_DB);
//     } catch(e) {}
// }

// async function applyAllOverlays(page) {
//     if(!page) return;
//     await injectBlackOverlay(page);
//     await injectOfficialWatermark(page);
//     await injectRandomPicOverlay(page);
//     await injectVideoOverlay(page);
//     await injectScoreboardOverlay(page); // SCOREBOARD ACTIVATED
// }

// // =========================================================================================
// // 🛡️ NETWORK BLOCKER & FIREWALL
// // =========================================================================================
// async function setupNetworkAdBlocker(p) {
//     if (!p) return;
//     try {
//         await p.setRequestInterception(true);
//         p.on('request', (request) => {
//             const url = request.url().toLowerCase();
//             const type = request.resourceType();

//             if (request.isNavigationRequest() && request.frame() === p.mainFrame()) {
//                 const targetUrl = request.url().toLowerCase();
//                 const adKeywords = ['popads', 'exoclick', 'adsterra', 'onclickads', 'jerkmate', 'adrevenue', 'fanduel', 'bet', 'casino'];
//                 if (adKeywords.some(keyword => targetUrl.includes(keyword))) {
//                     request.abort().catch(()=>{});
//                     return;
//                 }
//             }

//             if (url.includes('popads') || url.includes('exoclick') || url.includes('adsterra') || url.includes('onclickads') || url.includes('jerkmate') || url.includes('adrevenue') || url.includes('fanduel') || url.includes('doubleclick') || (type === 'script' && (url.includes('analytics') || url.includes('tracking') || url.includes('ad-delivery') || url.includes('pop') || url.includes('zone')))) {
//                 request.abort().catch(()=>{});
//             } else {
//                 request.continue().catch(()=>{});
//             }
//         });
//     } catch (e) {}
// }

// async function applyPreloadFirewall(p) {
//     if (!p) return;
//     try {
//         await p.evaluateOnNewDocument(() => {
//             const originalAttachShadow = Element.prototype.attachShadow;
//             Element.prototype.attachShadow = function(init) {
//                 if (init && init.mode === 'closed') init.mode = 'open'; 
//                 const shadowRoot = originalAttachShadow.call(this, init);
//                 const observer = new MutationObserver(() => {
//                     const adElements = shadowRoot.querySelectorAll('in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"], [src*="adexchangerapid"]');
//                     if (adElements.length > 0) { this.remove(); }
//                 });
//                 observer.observe(shadowRoot, { childList: true, subtree: true });
//                 return shadowRoot;
//             };
//             Element.prototype.attachShadow.toString = function() { return "function attachShadow() { [native code] }"; };
//             window.alert = function() {}; window.confirm = function() { return true; }; window.prompt = function() { return null; }; window.open = function() { return null; };
//             Object.defineProperty(window, 'onbeforeunload', { configurable: true, get: function() { return null; }, set: function() { return null; } });
//             document.addEventListener('click', (e) => {
//                 const target = e.target;
//                 if (target && (target.tagName === 'A' || target.closest('a'))) {
//                     const link = target.tagName === 'A' ? target : target.closest('a');
//                     if (link.href && !link.href.includes(window.location.hostname) && !link.href.includes('javascript')) {
//                         e.preventDefault(); e.stopPropagation(); return false;
//                     }
//                 }
//             }, true);

//             const style = document.createElement('style');
//             // FIX 1: Pichli baar wali opacity: 0 hata di taake video fullscreen ho sake
//             style.textContent = `html, body { background-color: #000000 !important; overflow: hidden !important; } in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"] { display: none !important; opacity: 0 !important; pointer-events: none !important; }`;
//             document.documentElement.appendChild(style);

//             // FIX 2: Naya URL khulte hi puri website ke upar Instant Black Shield laga di
//             if (window.self === window.top) {
//                 const observer = new MutationObserver(() => {
//                     if (document.body && !document.getElementById('instant-black-shield')) {
//                         const shield = document.createElement('div');
//                         shield.id = 'instant-black-shield';
//                         shield.style.cssText = 'position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; background-color: #000000 !important; z-index: 2147483646 !important;';
//                         document.documentElement.appendChild(shield);
//                         observer.disconnect();
//                     }
//                 });
//                 observer.observe(document.documentElement, { childList: true, subtree: true });
//             }
//         });
//     } catch (e) {}
// }

// // =========================================================================================
// // 🛡️ UI OVERLAYS
// // =========================================================================================
// async function showLoadingUI(page, title, sub) {
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return; // 🛑 Empty URL par Reconnecting/Loading spinners block kar do
//     try {
//         await page.evaluate((t, s) => {
//             if (window.self !== window.top) return;
//             let overlay = document.getElementById('smart-stream-overlay');
//             if (overlay) {
//                 const titleEl = overlay.querySelector('.stream-title');
//                 const subEl = overlay.querySelector('.stream-sub');
//                 if (titleEl) titleEl.innerHTML = t;
//                 if (subEl) subEl.innerHTML = s;
//                 overlay.style.setProperty('display', 'flex', 'important');
//                 overlay.style.setProperty('opacity', '1', 'important');
//                 overlay.style.setProperty('z-index', '2147483647', 'important');
//             } else {
//                 overlay = document.createElement('div');
//                 overlay.id = 'smart-stream-overlay';
//                 overlay.innerHTML = `
//                     <style>
//                         #smart-stream-overlay { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; background: #000000 !important; z-index: 2147483647 !important; display: flex !important; flex-direction: column !important; justify-content: center !important; align-items: center !important; color: #ffffff !important; font-family: -apple-system, BlinkMacSystemFont, sans-serif !important; pointer-events: all !important; }
//                         .stream-spinner { width: 80px; height: 80px; border: 6px solid rgba(255, 255, 255, 0.1); border-top: 6px solid #e50914; border-radius: 50%; animation: spin-overlay 1s linear infinite; margin-bottom: 25px; box-shadow: 0 0 25px rgba(229, 9, 20, 0.4); }
//                         .progress-container { width: 300px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 10px; margin-bottom: 30px; overflow: hidden; position: relative; }
//                         .progress-bar-fill { width: 100%; height: 100%; background: linear-gradient(90deg, #e50914, #ff4d4d); position: absolute; left: -100%; animation: shift-progress 2s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
//                         @keyframes spin-overlay { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
//                         @keyframes shift-progress { 0% { left: -100%; } 50% { left: 0; } 100% { left: 100%; } }
//                         .stream-title { font-size: 36px !important; font-weight: 800 !important; letter-spacing: 3px !important; margin-bottom: 15px !important; text-transform: uppercase !important; text-shadow: 0px 4px 10px rgba(0,0,0,0.8) !important; }
//                         .stream-sub { font-size: 20px !important; color: #cccccc !important; text-align: center !important; line-height: 1.6 !important; }
//                     </style>
//                     <div class="stream-spinner"></div>
//                     <div class="progress-container"><div class="progress-bar-fill"></div></div>
//                     <div class="stream-title">${t}</div>
//                     <div class="stream-sub">${s}</div>
//                 `;
//                 document.documentElement.appendChild(overlay);
//             }
//         }, title, sub);
//     } catch (e) {}
// }

// async function hideLoadingUI(page) {
//     try {
//         await page.evaluate(() => {
//             // FIX 3: Jab video ready ho jaye, toh Spinner aur Black Shield dono ko aik sath hata do
//             const overlays = document.querySelectorAll('#smart-stream-overlay, #instant-black-shield');
//             overlays.forEach(overlay => overlay.remove());
//         });
//     } catch (e) {}
// }

// function setupOBSConfig() {
//     const obsDir = path.join(os.homedir(), '.config', 'obs-studio');
//     const profilesDir = path.join(obsDir, 'basic', 'profiles', 'Untitled');
//     const scenesDir = path.join(obsDir, 'basic', 'scenes');

//     fs.mkdirSync(profilesDir, { recursive: true }); fs.mkdirSync(scenesDir, { recursive: true });

//     fs.writeFileSync(path.join(obsDir, 'global.ini'), `[General]\nLicenseAccepted=true\n[BasicWindow]\nShowAutoConfig=false\nWarned=true\n[OBSWebSocket]\nServerEnabled=true\nServerPort=4455\nServerPassword=secret\n`);
    
//     fs.writeFileSync(path.join(profilesDir, 'basic.ini'), `[General]
// Name=Untitled
// [Video]
// BaseCX=${RES_W}
// BaseCY=${RES_H}
// OutputCX=${RES_W}
// OutputCY=${RES_H}
// FPSCommon=30
// [Output]
// Mode=Advanced
// [AdvOut]
// TrackIndex=1
// RecType=Standard
// Encoder=obs_x264
// [obs_x264]
// bitrate=${BITRATE}
// keyint_sec=2
// preset=ultrafast
// profile=main
// tune=zerolatency
// `);

//     let rtmpServer = ""; let streamKey = "";
//     if (YT_KEY && YT_KEY.trim() !== '') {
//         rtmpServer = "rtmp://a.rtmp.youtube.com/live2/"; streamKey = YT_KEY.trim();
//         console.log(`[🚀] TARGET PLATFORM: YOUTUBE`);
//     } else if (FB_KEY && FB_KEY.trim() !== '') {
//         rtmpServer = "rtmps://live-api-s.facebook.com:443/rtmp/"; streamKey = FB_KEY.trim(); 
//         console.log(`[🚀] TARGET PLATFORM: FACEBOOK`);
//     } else {
//         console.log(`[❌] ERROR: Kam az kam ek Stream Key (YouTube ya Facebook) daalna zaroori hai!`);
//         process.exit(1);
//     }

//     const serviceJson = { "settings": { "server": rtmpServer, "key": streamKey }, "type": "rtmp_custom" };
//     fs.writeFileSync(path.join(profilesDir, 'service.json'), JSON.stringify(serviceJson, null, 2));

//     const sceneJson = {
//         "current_scene": "WaitingScene", "current_program_scene": "WaitingScene", "name": "Untitled",
//         "scene_order": [{"name": "WaitingScene"}, {"name": "MainScene"}],
//         "sources": [
//             { "id": "xshm_input", "name": "Screen", "settings": { "show_cursor": false } },
//             { "id": "pulse_output_capture", "name": "Audio", "settings": {} },
//             { "id": "scene", "name": "MainScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true}, {"name": "Audio", "id": 2, "visible": true} ] } },
//             { "id": "scene", "name": "WaitingScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true} ] } }
//         ]
//     };
//     fs.writeFileSync(path.join(scenesDir, 'Untitled.json'), JSON.stringify(sceneJson, null, 2));
// }

// async function forcePlayerFullscreen(p) {
//     if (!p) return;
//     try {
//         await p.evaluate(() => {
//             document.documentElement.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('overflow', 'hidden', 'important');
//             document.documentElement.style.setProperty('overflow', 'hidden', 'important');

//             let iframes = Array.from(document.querySelectorAll('iframe'));
//             let mainIframe = null; let maxScore = -1;
//             iframes.forEach(ifr => {
//                 let w = ifr.clientWidth; let h = ifr.clientHeight; let area = w * h;
//                 if (area < 5000) return; let score = area;
//                 if (ifr.hasAttribute('allowfullscreen') || ifr.hasAttribute('webkitallowfullscreen')) score += 10000000;
//                 if (h > w) score = -1;
//                 if (score > maxScore) { maxScore = score; mainIframe = ifr; }
//             });

//             if (mainIframe) {
//                 iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                 mainIframe.style.setProperty('position', 'fixed', 'important');
//                 mainIframe.style.setProperty('top', '0px', 'important');
//                 mainIframe.style.setProperty('left', '0px', 'important');
//                 mainIframe.style.setProperty('width', '100vw', 'important');
//                 mainIframe.style.setProperty('height', '100vh', 'important');
//                 mainIframe.style.setProperty('z-index', '2147483645', 'important'); 
//                 mainIframe.style.setProperty('background-color', 'black', 'important');
//                 mainIframe.style.setProperty('border', 'none', 'important');
//                 mainIframe.style.setProperty('opacity', '1', 'important');
//                 mainIframe.style.setProperty('display', 'block', 'important');
//                 mainIframe.style.setProperty('visibility', 'visible', 'important');
//             }

//             const junkClasses = '.chat, #chat, header, footer, .sidebar, .banner, .ads, [class*="overlay"]:not(#smart-stream-overlay):not(#stream-recovery-overlay):not(#sport4u-watermark):not(#sport4u-black-overlay):not(#sport4u-random-pic):not(#sport4u-video-overlay)';
//             document.querySelectorAll(junkClasses).forEach(el => { try { el.remove(); } catch(e){ el.style.setProperty('display', 'none', 'important'); } });
//         });
//     } catch(e) {}
// }

// async function waitForActiveVisualReady(p) {
//     // 🟢 Agar black screen hai toh video dhundhne ka 20s wait bypass kar do
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return true; 
    
//     if (!p) return false;
//     let readyCount = 0;
//     for (let i = 0; i < 40; i++) { // Max 20 seconds
//         try {
//             const framePromises = p.frames().map(async (frame) => {
//                 if (frame.isDetached()) return false;
//                 try {
//                     return await frame.evaluate(() => {
//                         const v = document.querySelector('video:not(#sport4u-video-overlay)');
//                         return (v && !v.paused && v.currentTime > 0);
//                     });
//                 } catch(err) { return false; }
//             });
            
//             const results = await Promise.all(framePromises);
//             const isReady = results.some(r => r === true);
            
//             if (isReady) readyCount++; else readyCount = 0;
//             if (readyCount >= 3) return true; // 3 baar tasalli karega
//         } catch(e) {}
//         await new Promise(r => setTimeout(r, 500));
//     }
//     return false;
// }

// async function triggerSmartUnmute(p) {
//     for (const frame of p.frames()) {
//         try {
//             if (frame.isDetached()) continue;
//             await frame.evaluate(() => {
//                 const potentialElements = Array.from(document.querySelectorAll('button, div, span, a, i'));
//                 potentialElements.forEach(el => {
//                     const text = (el.innerText || el.textContent || '').trim().toUpperCase();
//                     const onClickStr = (el.getAttribute('onclick') || '').toLowerCase();
//                     const matchesText = text.includes('UNMUTE') || text.includes('MUTE ME') || text.includes('STREAM UNMUTE') || text.includes('AUDIO');
//                     const matchesJS = onClickStr.includes('unmute') || onClickStr.includes('volume') || onClickStr.includes('audio');
//                     if (matchesText || matchesJS) {
//                         const rect = el.getBoundingClientRect();
//                         const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';
//                         if (isVisible) { try { el.click(); } catch(e) {} try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } catch(e) {} }
//                     }
//                 });
//                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(media => { if (media.muted) { media.muted = false; media.volume = 1.0; } });
//             }).catch(() => {});
//         } catch (e) {}
//     }
// }

// async function initializeVideo(p, startMuted) {
//     if (!p) return;
    
//     // 🔴 FIX 1: Agar YAML mein audio OFF hai, toh stream ko permanently mute kar do
//     if (!ENABLE_STREAM_AUDIO) startMuted = true;
    
//     try {
//         if (SERVER_SELECTION !== 'None') {
//             console.log(`[*] Clicking specific Server: ${SERVER_SELECTION}`);
//             let serverClicked = false; let serverAttempts = 0;
//             while (!serverClicked && serverAttempts < 10) { 
//                 serverAttempts++;
//                 try {
//                     const clickSuccess = await p.evaluate((serverName) => {
//                         const buttons = Array.from(document.querySelectorAll('button'));
//                         const targetBtn = buttons.find(b => b.innerText && b.innerText.trim().includes(serverName));
//                         if (targetBtn) { targetBtn.click(); return true; }
//                         return false;
//                     }, SERVER_SELECTION);
//                     if (clickSuccess) { serverClicked = true; await new Promise(r => setTimeout(r, 2000)); await p.bringToFront(); } 
//                     else await new Promise(r => setTimeout(r, 2000));
//                 } catch (err) { await new Promise(r => setTimeout(r, 2000)); }
//             }
//         }

//         console.log('[*] Checking if Video is Autoplaying or Needs a Play Button...');
//         let isVideoPlaying = false; let attempts = 0;

//         while (!isVideoPlaying && attempts < 15) {
//             for (const frame of p.frames()) {
//                 try {
//                     if (frame.isDetached()) continue;
//                     const autoPlayed = await frame.evaluate(() => {
//                         let playing = false;
//                         document.querySelectorAll('video:not(#sport4u-video-overlay)').forEach(v => { 
//                             if (v.clientWidth > 50) { 
//                                 // 🟢 KING1 FIX: Force Unmute & Play aggressive check
//                                 if (v.paused) {
//                                     v.muted = false;
//                                     v.volume = 1.0;
//                                     v.play().catch(()=>{}); 
//                                 }
//                                 if (!v.paused && v.currentTime > 0) {
//                                     v.muted = false; 
//                                     v.volume = 1.0; 
//                                     playing = true; 
//                                 }
//                             } 
//                         });
//                         return playing;
//                     });
//                     if (autoPlayed) { isVideoPlaying = true; break; }

//                     const playBtn = await frame.$('.jw-icon-display[aria-label="Play"], button[data-plyr="play"], .vjs-big-play-button, [class*="unmute"], .fp-play, .play-wrapper, #play-btn'); // Added generic classes
//                     if (playBtn) {
//                         const isVisible = await frame.evaluate(el => { const style = window.getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'; }, playBtn);
//                         if (isVisible) { await frame.evaluate(el => el.click(), playBtn); await new Promise(r => setTimeout(r, 3000)); isVideoPlaying = true; break; }
//                     }
//                 } catch (err) {}
//             }
//             if (!isVideoPlaying) await new Promise(r => setTimeout(r, 2000));
//             attempts++;
//         }

//         console.log('[*] Scanning for Exact Real Video Player...');
//         let targetFrame = null;
//         for (const frame of p.frames()) {
//             try { const isRealLiveStream = await frame.evaluate(() => { const vid = document.querySelector('video:not(#sport4u-video-overlay)'); return vid && vid.clientWidth > 50 && vid.clientHeight > 50; }); if (isRealLiveStream) { targetFrame = frame; break; } } catch (e) { }
//         }

//         await forcePlayerFullscreen(p);

//         await p.evaluate(() => {
//             setInterval(() => {
//                 try {
//                     let iframes = Array.from(document.querySelectorAll('iframe'));
//                     let mainIframe = iframes.find(ifr => ifr.style.width === '100vw' && ifr.style.height === '100vh');
//                     if (mainIframe) {
//                         iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                     }
//                 } catch (err) {}
//             }, 500); 
//         }).catch(() => {});

//         if(targetFrame) {
//             await targetFrame.evaluate((muteVideo) => {
//                 window.isStreamMuted = muteVideo; 
//                 setInterval(() => {
//                     try {
//                         const style = document.createElement('style');
//                         style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//                         document.head.appendChild(style);

//                         const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         let realVideo = null;

//                         mediaElements.forEach(media => { media.muted = window.isStreamMuted; media.volume = window.isStreamMuted ? 0.0 : 1.0; });
//                         if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//                         for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//                         if (!realVideo && videos.length > 0) realVideo = videos[0];

//                         if (realVideo) { 
//                             let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//                             playerWrap.style.setProperty('position', 'fixed', 'important');
//                             playerWrap.style.setProperty('top', '0px', 'important');
//                             playerWrap.style.setProperty('left', '0px', 'important');
//                             playerWrap.style.setProperty('width', '100vw', 'important');
//                             playerWrap.style.setProperty('height', '100vh', 'important');
//                             playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//                             playerWrap.style.setProperty('background-color', 'black', 'important');
//                             playerWrap.style.setProperty('opacity', '1', 'important');
//                             playerWrap.style.setProperty('visibility', 'visible', 'important');
//                             playerWrap.style.setProperty('display', 'block', 'important');
//                             if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//                             realVideo.style.setProperty('object-fit', 'contain', 'important');
//                         }
//                     } catch(err) {}
//                 }, 500); 
//             }, startMuted).catch(() => {});
//         }

//     } catch (e) { }

//     // FIX: Smart Unmute tab hi chalega jab YAML mein Audio ON ho
//     if (!startMuted && ENABLE_STREAM_AUDIO) { await triggerSmartUnmute(p); await new Promise(r => setTimeout(r, 1000)); }
    
//     // INJECT ALL OVERLAYS NOW
//     await applyAllOverlays(p);
// }

// async function checkPageStatus(p) {
//     if (!p) return { status: 'DEAD' };
    
//     // 🟢 Agar empty URL hai toh isko hamesha HEALTHY declare karo taake Watchdog page ko refresh ya reload na kare
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) {
//         return { status: 'HEALTHY', currentTime: Date.now() / 1000, decodedFrames: 1000 };
//     }

//     try {
//         // Saare iframes ko ek sath check karne ki logic (Parallel Promises)
//         const framePromises = p.frames().map(async (frame) => {
//             if (frame.isDetached()) return null;
//             try {
//                 return await Promise.race([
//                     frame.evaluate(() => {
//                         const bodyText = document.body ? document.body.innerText.toLowerCase() : "";
//                         if (bodyText.includes("stream error") || bodyText.includes("stream unavailable") || bodyText.includes("404") || bodyText.includes("domain is blocked") || bodyText.includes("error: forbidden")) {
//                             return { status: 'CRITICAL_ERROR' };
//                         }
                        
//                         // Video dhundne ki ninja technique
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         for (let v of videos) {
//                             if (v.clientWidth > 10 || !v.paused) {
//                                 let frames = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : (v.webkitDecodedFrameCount || 0);
//                                 return { status: 'HEALTHY', currentTime: v.currentTime, decodedFrames: frames };
//                             }
//                         }
//                         return null;
//                     }),
//                     new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 2000))
//                 ]);
//             } catch (err) { return null; }
//         });

//         const results = await Promise.all(framePromises);
        
//         // Agar kisi ek iframe mein bhi video mil gayi toh HEALTHY return kar do
//         for (let res of results) {
//             if (res && res.status === 'CRITICAL_ERROR') return res;
//             if (res && res.status === 'HEALTHY') return res;
//         }
        
//         return { status: 'LOADING_OR_DEAD' }; 
//     } catch (e) { return { status: 'DEAD' }; }
// }
// // =========================================================================================
// // 🔄 SINGLE-SYSTEM WATCHDOG
// // =========================================================================================
// async function startWatchdog() {
//     let lastTime = -1; 
//     let lastDecodedFrames = -1; 
//     let frozenTimestamp = Date.now();
//     let ticks = 0; let setupTime = Date.now(); 
//     let isWarmup = true; const WARMUP_MS = 15000; 
//     let strikes = 0; 
//     let streamStartTime = Date.now();

//     while (true) {
//         if (!browser || !browser.isConnected()) {
//             console.log('\n[🚨] BROWSER DISCONNECTED -> RESTARTING SYSTEM');
//             return; 
//         }

//         let currentUrlStr = urlList[currentUrlIndex].url;
//         let activeStatus = await checkPageStatus(page);

//         if (phaseEndTime && Date.now() >= phaseEndTime) {
//             if (currentPhaseIndex + 1 < phases.length) {
//                 console.log(`\n[⏰] PHASE TIME UP! Switching to Next Phase...`);
//                 currentPhaseIndex++; urlList = phases[currentPhaseIndex].urls; currentUrlIndex = 0;
//                 currentUrlStr = urlList[currentUrlIndex].url;
//                 phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//                 activeStatus.status = 'PHASE_CHANGE'; 
//             } else { phaseEndTime = null; }
//         }

//         if (activeStatus.status === 'DEAD' || activeStatus.status === 'CRITICAL_ERROR' || activeStatus.status === 'LOADING_OR_DEAD') {
//             strikes++;
//             if (strikes < 5) {
//                 console.log(`[⚠️] WARNING: Stream reported ${activeStatus.status} (Strike ${strikes}/5). Verifying...`);
//                 await new Promise(r => setTimeout(r, 2000));
//                 continue; 
//             } else {
//                 activeStatus.status = 'DEAD'; 
//             }
//         } else {
//             strikes = 0; 
//         }

//         if (activeStatus.status === 'HEALTHY' && !isWarmup) {
//             let elapsedMs = Date.now() - streamStartTime;
//             let isExempted = NO_REFRESH_DOMAINS.some(domain => currentUrlStr.includes(domain));
//             if (elapsedMs > FORCE_REFRESH_MS && !isExempted) { activeStatus.status = 'FORCE_REFRESH'; }
//         }

//         if (activeStatus.status === 'HEALTHY') {
//             let isTimeStuck = (lastTime !== -1 && activeStatus.currentTime === lastTime && lastDecodedFrames === activeStatus.decodedFrames);
            
//             if (isTimeStuck) {
//                 // 🛡️ PATIENCE BOOST: 20 seconds tak buffer/freeze bardasht karega!
//                 if (Date.now() - frozenTimestamp > 20000) { activeStatus.status = 'FROZEN'; }
//             } else {
//                 lastTime = activeStatus.currentTime; 
//                 lastDecodedFrames = activeStatus.decodedFrames; 
//                 frozenTimestamp = Date.now();
                
//                 await hideLoadingUI(page); 
//                 for (const frame of page.frames()) {
//                     try { 
//                         if (!frame.isDetached()) { 
//                             frame.evaluate((audioOn) => { 
//                                 window.isStreamMuted = !audioOn; 
//                                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(m => { m.muted = !audioOn; m.volume = audioOn ? 1.0 : 0.0; }); 
//                             }, ENABLE_STREAM_AUDIO).catch(()=>{}); 
//                         } 
//                     } catch(e) {}
//                 }
//             }
//         }

//         ticks++;
//         if (ticks === 1 || ticks % 15 === 0) {
//             console.log(`\n==================================================`);
//             console.log(`[💓] STREAM HEARTBEAT: Status is ${activeStatus.status} | Time: ${activeStatus.currentTime !== undefined ? activeStatus.currentTime.toFixed(1) + 's' : 'N/A'} | Frames: ${activeStatus.decodedFrames !== undefined ? activeStatus.decodedFrames : 'N/A'}`);
//             console.log(`[▶️] CURRENTLY LIVE   : Server [${currentUrlIndex}] -> ${currentUrlStr}`);
//             console.log(`==================================================\n`);
//         }

//         if (activeStatus.status === 'FROZEN' || activeStatus.status === 'DEAD' || activeStatus.status === 'FORCE_REFRESH' || activeStatus.status === 'PHASE_CHANGE') {
            
//             strikes = 0; 
            
//             if (isWarmup && (Date.now() - setupTime < WARMUP_MS)) { 
//                 console.log(`[⏳] Ignoring ${activeStatus.status} because stream is in WARM-UP phase.`);
//                 await new Promise(r => setTimeout(r, 2000)); continue; 
//             }

//             console.log(`\n[!] ❌ WATCHDOG ACTION: ${activeStatus.status}. RELOADING PAGE...`);
//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch (e) {}

//             if (activeStatus.status !== 'PHASE_CHANGE' && activeStatus.status !== 'FORCE_REFRESH') {
//                 currentUrlIndex = (currentUrlIndex + 1) % urlList.length;
//             }
            
//             currentUrlStr = urlList[currentUrlIndex].url;

//             try { 
//                 await page.goto('about:blank'); 
//                 await showLoadingUI(page, "SWITCHING SERVER", "Connecting to a new stream...");
//             } catch(e) {}
            
//             try {
//                 await page.goto(currentUrlStr, { waitUntil: 'domcontentloaded', timeout: 60000 });
//                 await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
                
//                 await initializeVideo(page, false); 
                
//                 const activeVisualReady = await waitForActiveVisualReady(page);
//                 if (activeVisualReady) await hideLoadingUI(page);
//             } catch(e) { console.log(`[❌] Navigation Failed. Retrying next tick.`); }
            
//             setupTime = Date.now(); isWarmup = true; streamStartTime = Date.now(); 
//             lastTime = -1; lastDecodedFrames = -1; frozenTimestamp = Date.now();

//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {}
//         } 
//         await new Promise(r => setTimeout(r, 2000)); 
//     }
// }

// async function startDirectStreaming() {
//     console.log(`[*] Starting OBS Studio...`); setupOBSConfig();
//     obsProcess = spawn('obs', ['--startstreaming', '--minimize-to-tray']);
    
//     obsProcess.stdout.on('data', (data) => console.log(`[OBS]: ${data.toString().trim()}`));
//     obsProcess.stderr.on('data', (data) => {
//         const msg = data.toString().trim(); if (msg.includes('error') || msg.includes('fail')) console.log(`[OBS Error]: ${msg}`);
//     });

//     if (ENABLE_BACKGROUND_AUDIO) {
//         const bgAudiosInput = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100';
//         const audioConfigs = bgAudiosInput.split(',').map(a => a.trim()).filter(a => a.length > 0);
        
//         for (let config of audioConfigs) {
//             let parts = config.split('::');
//             let audioFile = parts[0].trim();
//             let rawVolume = parts.length > 1 ? parts[1].trim() : '100';
            
//             let tempPath = path.join(process.cwd(), audioFile);
//             if (fs.existsSync(tempPath)) {
//                 let volNumber = parseInt(rawVolume, 10); if (isNaN(volNumber)) volNumber = 100;
//                 let ffplayVolume = volNumber / 100;
//                 let aProc = spawn('ffplay', ['-nodisp', '-loop', '0', '-loglevel', 'warning', '-af', `volume=${ffplayVolume}`, tempPath]);
//                 audioProcesses.push(aProc);
//                 console.log(`[🎵] Playing Background Audio: ${audioFile} at ${volNumber}% volume`);
//             } else {
//                 console.log(`[❌] Background Audio NOT found: ${audioFile}`);
//             }
//         }
//     }

//     console.log('[*] Waiting for OBS to initialize...');
//     await new Promise(r => setTimeout(r, 6000));

//     let isObsConnected = false;
//     for (let attempt = 1; attempt <= 15; attempt++) {
//         try {
//             await Promise.race([obs.connect('ws://127.0.0.1:4455', 'secret'), new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 3000))]);
//             isObsConnected = true; console.log('[+] OBS Connected!'); break;
//         } catch (e) { await new Promise(r => setTimeout(r, 2000)); }
//     }

//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch(e){} }

// browserArgs = [
//         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
//         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', 
//         /* 🚨 REMOVED: '--disable-web-security' (This was triggering the fake block) */
//         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
//         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
//         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2',
//         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
//         // 🟢 KING1 FIX: Force Chrome to use the default ALSA audio device (PulseAudio)
//         '--alsa-output-device=default'
//     ];
//     if (PROXY_ENGINE.includes('Cloudflare')) browserArgs.push('--proxy-server=socks5://127.0.0.1:40000');

//     browser = await createBrowserInstance(browserArgs); 
//     page = (await browser.pages())[0];

//     browser.on('targetcreated', async (target) => { if (target.type() === 'page') { const newPage = await target.page(); setTimeout(async () => { if (newPage && newPage !== page) { try { await newPage.close(); } catch(e) {} } }, 500); } });

//     await setupNetworkAdBlocker(page);
//     await applyPreloadFirewall(page);
//     await page.bringToFront(); 

//     try { await page.goto(urlList[currentUrlIndex].url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) {}
//     await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
//     await initializeVideo(page, false); 
    
//     const activeVisualReady = await waitForActiveVisualReady(page);
//     if (activeVisualReady) await hideLoadingUI(page); 
    
//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {} }

//     console.log(`\n[🎥] INITIAL CAPTURE STATUS: Ready to Broadcast`);
//     phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//     await startWatchdog();
// }

// async function mainLoop() {
//     await loadAllPictures(); // 🖼️ Pehle images net se download kar lo aur memory mein save kar lo
//     while (true) {
//         try { await startDirectStreaming(); } 
//         catch (error) {
//             console.error('\n[🚨] FATAL ENGINE ERROR:', error.message);
//             await cleanup();
//             await new Promise(r => setTimeout(r, 3000));
//         }
//     }
// }

// async function cleanup() {
//     try { await obs.disconnect(); } catch (e) { } 
//     if (browser) { try { await browser.close(); } catch(e) { } browser = null; }
//     if (obsProcess) { try { obsProcess.kill('SIGKILL'); } catch(e) { } obsProcess = null; }
//     if (audioProcesses && audioProcesses.length > 0) { audioProcesses.forEach(ap => { try { ap.kill('SIGKILL'); } catch(e) {} }); audioProcesses = []; }
//     try { execSync('pkill -9 obs || true', { stdio: 'ignore' }); execSync('pkill -9 chrome || true', { stdio: 'ignore' }); execSync('pkill -9 puppeteer || true', { stdio: 'ignore' }); execSync('pkill -9 ffplay || true', { stdio: 'ignore' }); } catch (e) { }
// }

// process.on('SIGINT', async () => { await cleanup(); process.exit(0); });

// const exactDurationMs = parseDurationToMs(process.env.CUSTOM_DURATION || 'None');
// if (exactDurationMs) { setTimeout(async () => { await cleanup(); process.exit(0); }, exactDurationMs); } 
// else {
//     // 🔄 SMART HANDOFF SYSTEM: Naya runner jaldi trigger hoga taake usko setup ka poora time mile
//     setTimeout(() => {
//         try {
//             const targetUrls = process.env.TARGET_URLS || 'https://sport4u.online'; 
//             const quality = process.env.STREAM_QUALITY || '110KBps (Balanced 480p)'; 
//             const server = process.env.SERVER_SELECTION || 'None';
//             const format = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
//             const blackOverlayStatus = process.env.ENABLE_BLACK_OVERLAY || 'OFF'; 
//             const blackOverlayOpacity = process.env.BLACK_OVERLAY_OPACITY || '100';
//             const streamAudioStatus = process.env.ENABLE_STREAM_AUDIO || 'ON';
//             const bgAudioStatus = process.env.ENABLE_BACKGROUND_AUDIO || 'ON'; 
//             const bgAudiosInputStatus = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100'; 
//             const picOverlayStatus = process.env.ENABLE_PIC_OVERLAY || 'OFF'; 
//             const textOverlayStatus = process.env.ENABLE_TEXT_OVERLAY || 'ON';
//             const videoOverlayStatus = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
//             const watermarkIconStatus = process.env.WATERMARK_ICON || 'Football ⚽';
//             const videoPositionStatus = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
//             const videoShowStatus = process.env.VIDEO_SHOW_TIME || '10';
//             const videoHideStatus = process.env.VIDEO_HIDE_TIME || '5';
//             const scoreboardMatchesStatus = process.env.SCOREBOARD_MATCHES || 'OFF';
            
//             console.log("[⏳] SMART HANDOFF: Triggering new GitHub Workflow in background...");
//             const cmd = `gh workflow run main.yml -f target_urls="${targetUrls}" -f youtube_stream_key="${YT_KEY}" -f facebook_stream_key="${FB_KEY}" -f stream_format="${format}" -f stream_quality="${quality}" -f server_selection="${server}" -f proxy_engine="${PROXY_ENGINE}" -f enable_black_overlay="${blackOverlayStatus}" -f black_overlay_opacity="${blackOverlayOpacity}" -f enable_stream_audio="${streamAudioStatus}" -f enable_background_audio="${bgAudioStatus}" -f enable_pic_overlay="${picOverlayStatus}" -f pic_urls="${PIC_URLS_INPUT}" -f enable_text_overlay="${textOverlayStatus}" -f watermark_icon="${watermarkIconStatus}" -f center_power_text="${CENTER_POWER_TEXT}" -f enable_video_overlay="${videoOverlayStatus}" -f video_overlay_position="${videoPositionStatus}" -f video_show_time="${videoShowStatus}" -f video_hide_time="${videoHideStatus}" -f background_audios="${bgAudiosInputStatus}" -f scoreboard_matches="${scoreboardMatchesStatus}" -f custom_duration="None"`;
//             execSync(cmd, { stdio: 'inherit' });
            
//             // 8 Minutes (480000ms) overlap time for new runner setup and OBS takeover
//             setTimeout(async () => { 
//                 console.log("[🔄] Handoff Time! Stopping old stream to let the new runner take over instantly.");
//                 await cleanup(); 
//                 process.exit(0); 
//             }, 480000); 
//         } catch (err) { }
//     }, 21000000); // Trigger at 5 hours 50 minutes (21000000ms)
// }

// mainLoop();
































// ==================================== alhamdullah yeh teek hai bas eek dlhd mei pher see eek bara issue aya hai =======================







// const puppeteer = require('puppeteer-extra');
// const StealthPlugin = require('puppeteer-extra-plugin-stealth');
// puppeteer.use(StealthPlugin());

// const fs = require('fs');
// const path = require('path');
// const os = require('os');
// const { spawn, execSync } = require('child_process');
// const { OBSWebSocket } = require('obs-websocket-js'); 

// // =========================================================================================
// // 🛡️ GLOBAL CRASH PREVENTION SHIELD
// // =========================================================================================
// process.on('uncaughtException', (err) => {
//     console.error('\n========================================');
//     console.error('[💥] UNCAUGHT EXCEPTION');
//     console.error(err);
//     console.error('========================================\n');
// });

// process.on('unhandledRejection', (reason) => {
//     console.error('\n========================================');
//     console.error('[💥] UNHANDLED REJECTION');
//     console.error(reason);
//     console.error('========================================\n');
// });

// const obs = new OBSWebSocket(); 

// // =========================================================================================
// // ⏱️ BIG VARIABLE: FORCE AUTO-REFRESH TIME
// // =========================================================================================
// const FORCE_REFRESH_MINUTES = 9; 
// const FORCE_REFRESH_MS = FORCE_REFRESH_MINUTES * 60 * 1000;
// const NO_REFRESH_DOMAINS = ['youtube.com', 'facebook.com', 'streamed.pk', 'cricstreams.', 'sport4u.online', 'website-vercel-helper-d-jaja-3-2.vercel.app', 'websitestream.netlify.app'];

// // =========================================================================================
// // 🛠️ OUR CUSTOM OVERLAY ENV VARIABLES
// // =========================================================================================
// const selectedQuality = process.env.STREAM_QUALITY || 'Original (1080p Max)';
// const selectedFormat = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
// const ENABLE_BLACK_OVERLAY = process.env.ENABLE_BLACK_OVERLAY || 'OFF';
// const BLACK_OVERLAY_OPACITY = process.env.BLACK_OVERLAY_OPACITY || '100';
// const ENABLE_STREAM_AUDIO = process.env.ENABLE_STREAM_AUDIO !== 'OFF';
// const ENABLE_BACKGROUND_AUDIO = process.env.ENABLE_BACKGROUND_AUDIO === 'ON'; 
// const ENABLE_PIC_OVERLAY = process.env.ENABLE_PIC_OVERLAY === 'ON';
// const ENABLE_TEXT_OVERLAY = process.env.ENABLE_TEXT_OVERLAY === 'ON';
// const VIDEO_OVERLAY_MODE = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
// const VIDEO_OVERLAY_POSITION = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
// const VIDEO_SHOW_TIME = parseInt(process.env.VIDEO_SHOW_TIME) || 10;
// const VIDEO_HIDE_TIME = parseInt(process.env.VIDEO_HIDE_TIME) || 5;

// const WATERMARK_ICON_INPUT = process.env.WATERMARK_ICON || 'Football ⚽';
// const CENTER_POWER_TEXT = process.env.CENTER_POWER_TEXT || 'None';
// let MATCH_ICON = '⚽';
// if (WATERMARK_ICON_INPUT.includes('Cricket')) MATCH_ICON = '🏏';
// else if (WATERMARK_ICON_INPUT.includes('Both')) MATCH_ICON = '⚽ 🏏';

// const SERVER_SELECTION = process.env.SERVER_SELECTION || 'None';
// const PROXY_ENGINE = process.env.PROXY_ENGINE || 'Cloudflare WARP (Recommended)';

// const YT_KEY = process.env.YOUTUBE_KEY || '';
// const FB_KEY = process.env.FACEBOOK_KEY || '';
// const PIC_URLS_INPUT = process.env.PIC_URLS || '';

// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH UEFA NATIONS LEAGUE)
// // =========================================================================================
// // const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// // const TEAM_DB = {
// //     // --- UEFA NATIONS LEAGUE A GROUPS ---
// //     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' },
// //     3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
// //     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
// //     7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
// //     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' },
// //     11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
// //     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' },
// //     15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

// //     // --- OTHER TOP COUNTRIES ---
// //     21: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 22: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
// //     23: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 24: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
// //     25: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 26: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
// //     27: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 28: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
// //     29: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 30: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

// //     // --- CLUBS (Original Wikimedia SVGs - No Size Errors) ---
// //     51: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
// //     52: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
// //     53: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
// //     54: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
// //     55: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
// //     56: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
// //     57: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
// //     58: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
// //     59: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
// //     60: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
// //     61: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' }
// // };


// // =========================================================================================
// // ⚽ SCOREBOARD TEAM DATABASE (WITH ALL UEFA LEAGUES A, B, C, D)
// // =========================================================================================
// const SCOREBOARD_LEAGUE = process.env.SCOREBOARD_LEAGUE || 'OFF';
// const SCOREBOARD_MATCHES = process.env.SCOREBOARD_MATCHES || 'OFF';

// const TEAM_DB = {
//     // --- UEFA LEAGUE A ---
//     // Group A1
//     1: { name: 'France', flag: 'https://flagcdn.com/w40/fr.png' }, 2: { name: 'Italy', flag: 'https://flagcdn.com/w40/it.png' }, 3: { name: 'Belgium', flag: 'https://flagcdn.com/w40/be.png' }, 4: { name: 'Türkiye', flag: 'https://flagcdn.com/w40/tr.png' },
//     // Group A2
//     5: { name: 'Germany', flag: 'https://flagcdn.com/w40/de.png' }, 6: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' }, 7: { name: 'Serbia', flag: 'https://flagcdn.com/w40/rs.png' }, 8: { name: 'Greece', flag: 'https://flagcdn.com/w40/gr.png' },
//     // Group A3
//     9: { name: 'Spain', flag: 'https://flagcdn.com/w40/es.png' }, 10: { name: 'Croatia', flag: 'https://flagcdn.com/w40/hr.png' }, 11: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' }, 12: { name: 'Czechia', flag: 'https://flagcdn.com/w40/cz.png' },
//     // Group A4
//     13: { name: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' }, 14: { name: 'Denmark', flag: 'https://flagcdn.com/w40/dk.png' }, 15: { name: 'Norway', flag: 'https://flagcdn.com/w40/no.png' }, 16: { name: 'Wales', flag: 'https://flagcdn.com/w40/gb-wls.png' },

//     // --- UEFA LEAGUE B ---
//     // Group B1
//     17: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 18: { name: 'Switzerland', flag: 'https://flagcdn.com/w40/ch.png' }, 19: { name: 'Slovenia', flag: 'https://flagcdn.com/w40/si.png' }, 20: { name: 'North Macedonia', flag: 'https://flagcdn.com/w40/mk.png' },
//     // Group B2
//     21: { name: 'Hungary', flag: 'https://flagcdn.com/w40/hu.png' }, 22: { name: 'Ukraine', flag: 'https://flagcdn.com/w40/ua.png' }, 23: { name: 'Georgia', flag: 'https://flagcdn.com/w40/ge.png' }, 24: { name: 'Northern Ireland', flag: 'https://flagcdn.com/w40/gb-nir.png' },
//     // Group B3
//     25: { name: 'Israel', flag: 'https://flagcdn.com/w40/il.png' }, 26: { name: 'Austria', flag: 'https://flagcdn.com/w40/at.png' }, 27: { name: 'Republic of Ireland', flag: 'https://flagcdn.com/w40/ie.png' }, 28: { name: 'Kosovo', flag: 'https://flagcdn.com/w40/xk.png' },
//     // Group B4
//     29: { name: 'Poland', flag: 'https://flagcdn.com/w40/pl.png' }, 30: { name: 'Bosnia and Herzegovina', flag: 'https://flagcdn.com/w40/ba.png' }, 31: { name: 'Romania', flag: 'https://flagcdn.com/w40/ro.png' }, 32: { name: 'Sweden', flag: 'https://flagcdn.com/w40/se.png' },

//     // --- UEFA LEAGUE C ---
//     // Group C1
//     33: { name: 'Albania', flag: 'https://flagcdn.com/w40/al.png' }, 34: { name: 'Finland', flag: 'https://flagcdn.com/w40/fi.png' }, 35: { name: 'Belarus', flag: 'https://flagcdn.com/w40/by.png' }, 36: { name: 'San Marino', flag: 'https://flagcdn.com/w40/sm.png' },
//     // Group C2
//     37: { name: 'Montenegro', flag: 'https://flagcdn.com/w40/me.png' }, 38: { name: 'Armenia', flag: 'https://flagcdn.com/w40/am.png' }, 39: { name: 'Cyprus', flag: 'https://flagcdn.com/w40/cy.png' }, 40: { name: 'Latvia', flag: 'https://flagcdn.com/w40/lv.png' },
//     // Group C3
//     41: { name: 'Kazakhstan', flag: 'https://flagcdn.com/w40/kz.png' }, 42: { name: 'Slovakia', flag: 'https://flagcdn.com/w40/sk.png' }, 43: { name: 'Faroe Islands', flag: 'https://flagcdn.com/w40/fo.png' }, 44: { name: 'Moldova', flag: 'https://flagcdn.com/w40/md.png' },
//     // Group C4
//     45: { name: 'Iceland', flag: 'https://flagcdn.com/w40/is.png' }, 46: { name: 'Bulgaria', flag: 'https://flagcdn.com/w40/bg.png' }, 47: { name: 'Estonia', flag: 'https://flagcdn.com/w40/ee.png' }, 48: { name: 'Luxembourg', flag: 'https://flagcdn.com/w40/lu.png' },

//     // --- UEFA LEAGUE D ---
//     // Group D1
//     49: { name: 'Malta', flag: 'https://flagcdn.com/w40/mt.png' }, 50: { name: 'Gibraltar', flag: 'https://flagcdn.com/w40/gi.png' }, 51: { name: 'Andorra', flag: 'https://flagcdn.com/w40/ad.png' },
//     // Group D2
//     52: { name: 'Lithuania', flag: 'https://flagcdn.com/w40/lt.png' }, 53: { name: 'Azerbaijan', flag: 'https://flagcdn.com/w40/az.png' }, 54: { name: 'Liechtenstein', flag: 'https://flagcdn.com/w40/li.png' },

//     // --- OTHER TOP COUNTRIES ---
//     61: { name: 'Argentina', flag: 'https://flagcdn.com/w40/ar.png' }, 62: { name: 'Brazil', flag: 'https://flagcdn.com/w40/br.png' },
//     63: { name: 'Uruguay', flag: 'https://flagcdn.com/w40/uy.png' }, 64: { name: 'Colombia', flag: 'https://flagcdn.com/w40/co.png' },
//     65: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }, 66: { name: 'Mexico', flag: 'https://flagcdn.com/w40/mx.png' },
//     67: { name: 'Morocco', flag: 'https://flagcdn.com/w40/ma.png' }, 68: { name: 'Algeria', flag: 'https://flagcdn.com/w40/dz.png' },
//     69: { name: 'Nigeria', flag: 'https://flagcdn.com/w40/ng.png' }, 70: { name: 'Senegal', flag: 'https://flagcdn.com/w40/sn.png' },

//     // --- CLUBS ---
//     81: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' }, 
//     82: { name: 'Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     83: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     84: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     85: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' },
//     86: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     87: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     88: { name: 'Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' }, 
//     89: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     90: { name: 'Juventus', flag: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Juventus_FC_2017_icon_%28black%29.svg' },
//     91: { name: 'Al Nassr', flag: 'https://upload.wikimedia.org/wikipedia/en/b/b3/Al-Nassr.svg' },




// // --- PREMIER LEAGUE ---
//     101: { name: 'AFC Bournemouth', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     102: { name: 'Arsenal', flag: 'https://upload.wikimedia.org/wikipedia/en/5/53/Arsenal_FC.svg' }, 
//     103: { name: 'Aston Villa', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     104: { name: 'Brentford', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     105: { name: 'Brighton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     106: { name: 'Chelsea', flag: 'https://upload.wikimedia.org/wikipedia/en/c/cc/Chelsea_FC.svg' },
//     107: { name: 'Coventry City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     108: { name: 'Crystal Palace', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     109: { name: 'Everton', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     110: { name: 'Fulham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     111: { name: 'Hull City', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     112: { name: 'Ipswich Town', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     113: { name: 'Leeds United', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     114: { name: 'Liverpool', flag: 'https://upload.wikimedia.org/wikipedia/en/0/0c/Liverpool_FC.svg' }, 
//     115: { name: 'Man City', flag: 'https://upload.wikimedia.org/wikipedia/en/e/eb/Manchester_City_FC_badge.svg' }, 
//     116: { name: 'Man United', flag: 'https://upload.wikimedia.org/wikipedia/en/7/7a/Manchester_United_FC_crest.svg' }, 
//     117: { name: 'Newcastle', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     118: { name: 'Nott\'m Forest', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     119: { name: 'Sunderland', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     120: { name: 'Tottenham', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LALIGA ---
//     121: { name: 'Athletic Club', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     122: { name: 'Atletico Madrid', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     123: { name: 'CA Osasuna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     124: { name: 'Deportivo Alaves', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     125: { name: 'Elche CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     126: { name: 'FC Barcelona', flag: 'https://upload.wikimedia.org/wikipedia/en/4/47/FC_Barcelona_%28crest%29.svg' }, 
//     127: { name: 'Getafe CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     128: { name: 'Levante UD', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     129: { name: 'Malaga CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     130: { name: 'Rayo Vallecano', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     131: { name: 'RC Celta', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     132: { name: 'Deportivo La Coruna', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     133: { name: 'Espanyol', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     134: { name: 'Real Betis', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     135: { name: 'Real Madrid', flag: 'https://upload.wikimedia.org/wikipedia/en/5/56/Real_Madrid_CF.svg' },
//     136: { name: 'Racing Santander', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     137: { name: 'Real Sociedad', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     138: { name: 'Sevilla FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     139: { name: 'Valencia CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     140: { name: 'Villarreal CF', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- BUNDESLIGA ---
//     141: { name: 'FC Koln', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     142: { name: 'Union Berlin', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     143: { name: 'Mainz 05', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     144: { name: 'Bayer Leverkusen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     145: { name: 'Borussia Dortmund', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     146: { name: 'M\'gladbach', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     147: { name: 'Eintracht Frankfurt', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     148: { name: 'FC Augsburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     149: { name: 'FC Bayern Munich', flag: 'https://upload.wikimedia.org/wikipedia/commons/1/1b/FC_Bayern_M%C3%BCnchen_logo_%282017%29.svg' },
//     150: { name: 'Schalke 04', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     151: { name: 'Hamburger SV', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     152: { name: 'RB Leipzig', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     153: { name: 'SC Freiburg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     154: { name: 'SC Paderborn', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     155: { name: 'SV Elversberg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     156: { name: 'Werder Bremen', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     157: { name: 'TSG Hoffenheim', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     158: { name: 'VfB Stuttgart', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- LIGUE 1 ---
//     159: { name: 'AJ Auxerre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     160: { name: 'Angers SCO', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     161: { name: 'AS Monaco', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     162: { name: 'ES Troyes', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     163: { name: 'FC Lorient', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     164: { name: 'Le Havre', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     165: { name: 'Le Mans', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     166: { name: 'LOSC Lille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     167: { name: 'OGC Nice', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     168: { name: 'Marseille', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' }, 
//     169: { name: 'Lyon', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     170: { name: 'Paris FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     171: { name: 'PSG', flag: 'https://upload.wikimedia.org/wikipedia/en/a/a7/Paris_Saint-Germain_F.C..svg' },
//     172: { name: 'RC Lens', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     173: { name: 'Strasbourg', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     174: { name: 'Stade Brestois', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     175: { name: 'Stade Rennais', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },
//     176: { name: 'Toulouse FC', flag: 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg' },

//     // --- CRICKET (OFFICIAL COUNTRY FLAGS) ---
//     201: { name: 'Afghanistan', flag: 'https://flagcdn.com/w40/af.png' }, 202: { name: 'Australia', flag: 'https://flagcdn.com/w40/au.png' },
//     203: { name: 'Bangladesh', flag: 'https://flagcdn.com/w40/bd.png' }, 204: { name: 'England', flag: 'https://flagcdn.com/w40/gb-eng.png' },
//     205: { name: 'India', flag: 'https://flagcdn.com/w40/in.png' }, 206: { name: 'Ireland', flag: 'https://flagcdn.com/w40/ie.png' },
//     207: { name: 'New Zealand', flag: 'https://flagcdn.com/w40/nz.png' }, 208: { name: 'Pakistan', flag: 'https://flagcdn.com/w40/pk.png' },
//     209: { name: 'South Africa', flag: 'https://flagcdn.com/w40/za.png' }, 210: { name: 'Sri Lanka', flag: 'https://flagcdn.com/w40/lk.png' },
//     211: { name: 'West Indies', flag: 'https://flagcdn.com/w40/jm.png' }, 212: { name: 'Zimbabwe', flag: 'https://flagcdn.com/w40/zw.png' },
//     213: { name: 'Canada', flag: 'https://flagcdn.com/w40/ca.png' }, 214: { name: 'Namibia', flag: 'https://flagcdn.com/w40/na.png' },
//     215: { name: 'Nepal', flag: 'https://flagcdn.com/w40/np.png' }, 216: { name: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
//     217: { name: 'Oman', flag: 'https://flagcdn.com/w40/om.png' }, 218: { name: 'Papua New Guinea', flag: 'https://flagcdn.com/w40/pg.png' },
//     219: { name: 'Scotland', flag: 'https://flagcdn.com/w40/gb-sct.png' }, 220: { name: 'UAE', flag: 'https://flagcdn.com/w40/ae.png' },
//     221: { name: 'USA', flag: 'https://flagcdn.com/w40/us.png' }
// };


// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)

// // =========================================================================================
// // 🖼️ PIC OVERLAY PRELOAD (Base64 & Downloader)
// // =========================================================================================
// let picSequenceData = []; // Ab sirf string nahi, objects save honge { src, duration }

// async function loadAllPictures() {
//     if (!ENABLE_PIC_OVERLAY) return;
//     picSequenceData = [];
    
//     // 1. Local Images (2 Seconds = 2000ms)
//     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
//     let seqIndex = 1;
//     while(true) {
//         let found = false;
//         for (let ext of possiblePicExts) {
//             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
//             if (fs.existsSync(tempPath)) {
//                 let extName = ext.replace('.', '');
//                 if (extName === 'jpg') extName = 'jpeg';
//                 const base64Data = fs.readFileSync(tempPath).toString('base64');
//                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
//                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
//                 found = true;
//                 break;
//             }
//         }
//         if (!found) break; 
//         seqIndex++;
//     }

//     // 2. URL Images Download (1 Second = 1000ms)
//     const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.startsWith('http'));
//     for (let i = 0; i < urls.length; i++) {
//         try {
//             console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
//             const resp = await fetch(urls[i]);
//             const arrayBuffer = await resp.arrayBuffer();
//             const base64Data = Buffer.from(arrayBuffer).toString('base64');
//             const contentType = resp.headers.get('content-type') || 'image/jpeg';
//             picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
//             console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
//         } catch(e) {
//             console.log(`[❌] Failed to download URL Pic ${i+1}: ${urls[i]}`);
//         }
//     }
// }


// // async function loadAllPictures() {
// //     if (!ENABLE_PIC_OVERLAY) return;
// //     picSequenceData = [];
    
// //     // 1. Local Images (2 Seconds = 2000ms)
// //     const possiblePicExts = ['.png', '.jpg', '.jpeg', '.webp'];
// //     let seqIndex = 1;
// //     while(true) {
// //         let found = false;
// //         for (let ext of possiblePicExts) {
// //             let tempPath = path.join(process.cwd(), `picSequence${seqIndex}${ext}`);
// //             if (fs.existsSync(tempPath)) {
// //                 let extName = ext.replace('.', '');
// //                 if (extName === 'jpg') extName = 'jpeg';
// //                 const base64Data = fs.readFileSync(tempPath).toString('base64');
// //                 picSequenceData.push({ src: `data:image/${extName};base64,${base64Data}`, duration: 2000 });
// //                 console.log(`[🖼️] Found Local Sequence Pic: picSequence${seqIndex}${ext} (2s)`);
// //                 found = true;
// //                 break;
// //             }
// //         }
// //         if (!found) break; 
// //         seqIndex++;
// //     }

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     // const urls = PIC_URLS_INPUT.split(',').map(u => u.trim()).filter(u => u.length > 0);

// //     // 2. Dynamic Input Images (URL ya Base64) (1 Second = 1000ms)
// //     // Filter updated to allow both 'http' and 'data:image'
// //     const urls = PIC_URLS_INPUT.split('::').map(u => u.trim()).filter(u => u.length > 0);
    
// //     for (let i = 0; i < urls.length; i++) {
// //         try {
// //             if (urls[i].startsWith('data:image')) {
// //                 // Agar input pehle se Base64 hai, toh seedha add kar do (Download ki zaroorat nahi)
// //                 picSequenceData.push({ src: urls[i], duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded Base64 Pic ${i+1} (1s)`);
                
// //             } else if (urls[i].startsWith('http')) {
// //                 // Agar normal URL hai, toh fetch karke Base64 banalo
// //                 console.log(`[🖼️] Downloading URL Pic ${i+1}...`);
// //                 const resp = await fetch(urls[i]);
// //                 const arrayBuffer = await resp.arrayBuffer();
// //                 const base64Data = Buffer.from(arrayBuffer).toString('base64');
// //                 const contentType = resp.headers.get('content-type') || 'image/jpeg';
                
// //                 picSequenceData.push({ src: `data:${contentType};base64,${base64Data}`, duration: 1000 });
// //                 console.log(`[🖼️] Successfully loaded URL Pic ${i+1} (1s)`);
// //             }
// //         } catch(e) {
// //             console.log(`[❌] Failed to process Pic ${i+1}`);
// //         }
// //     }
// // }


// // =========================================================================================
// // 🎬 VIDEO OVERLAY PRELOAD (Base64)
// // =========================================================================================
// let videoOverlayBase64 = null;
// if (VIDEO_OVERLAY_MODE !== 'OFF') {
//     const videoOverlayPath = path.join(process.cwd(), 'video', 'video1.mp4'); 
//     if (fs.existsSync(videoOverlayPath)) {
//         const base64Data = fs.readFileSync(videoOverlayPath).toString('base64');
//         videoOverlayBase64 = `data:video/mp4;base64,${base64Data}`;
//         console.log(`[🎬] Found Video Overlay: video1.mp4 loaded into memory successfully.`);
//     } else {
//         console.log(`[🎬] Video Overlay NOT found. Skipping video overlay function.`);
//     }
// }

// let RES_W = 1920, RES_H = 1080, BITRATE = 5000;
// if (selectedQuality === '360p') { RES_W = 640; RES_H = 360; BITRATE = 800; }
// else if (selectedQuality === '480p') { RES_W = 854; RES_H = 480; BITRATE = 1500; }
// else if (selectedQuality === '720p') { RES_W = 1280; RES_H = 720; BITRATE = 3000; }
// else if (selectedQuality === '1080p') { RES_W = 1920; RES_H = 1080; BITRATE = 4500; }

// if (selectedFormat.includes('Shorts')) { let temp = RES_W; RES_W = RES_H; RES_H = temp; }
// console.log(`[🚀] Smart Engine Locked to: ${RES_W}x${RES_H} @ ${BITRATE}kbps`);

// // =========================================================================================
// // 🔄 DYNAMIC URL PARSER & PHASE SCHEDULER
// // =========================================================================================
// function parseDurationToMs(str) {
//     if (!str || str.toLowerCase() === 'none') return null;
//     let ms = 0; const hMatch = str.match(/(\d+)\s*h/i); const mMatch = str.match(/(\d+)\s*m/i);
//     if (hMatch) ms += parseInt(hMatch[1]) * 60 * 60 * 1000;
//     if (mMatch) ms += parseInt(mMatch[1]) * 60 * 1000;
//     return ms > 0 ? ms : null;
// }

// let rawUrls = (process.env.TARGET_URLS || '').trim();
// let IS_EMPTY_URL = false; // 🟢 Naya flag

// // Agar input empty hai ya kisi ne "None" likha hai
// if (rawUrls === '' || rawUrls.toLowerCase() === 'none') {
//     rawUrls = 'about:blank::None'; // Black blank page set karega
//     IS_EMPTY_URL = true; // 🟢 Flag ON kar diya
// }

// let phases = [];
// rawUrls.split('|').forEach(phaseStr => {
//     let parts = phaseStr.split('::');
//     let urlsPart = parts[0].trim();
//     let durationPart = parts.length > 1 ? parts[1].trim() : 'None';
    
//     let phaseUrls = urlsPart.split(',').map(u => {
//     let trimmed = u.trim();
//     let hangThreshold = 8000; 
//     if (trimmed.startsWith('!')) { hangThreshold = 20000; trimmed = trimmed.substring(1); }
//     // 🟢 UPDATE: Agar 'about:blank' hai toh uske aage https:// mat lagao
//     if (!trimmed.startsWith('http') && trimmed !== 'about:blank') trimmed = 'https://' + trimmed;
//     return { url: trimmed, hangTime: hangThreshold };
// }).filter(u => u.url !== 'https://');
    
//     if (phaseUrls.length > 0) {
//         phases.push({ urls: phaseUrls, durationStr: durationPart, durationMs: parseDurationToMs(durationPart) });
//     }
// });

// if (phases.length === 0) {
//     phases.push({ urls: [{ url: 'https://dadocric.st/player.php?id=starsp3&v=m', hangTime: 8000 }], durationStr: 'None', durationMs: null });
// }

// let currentPhaseIndex = 0;
// let urlList = phases[currentPhaseIndex].urls;
// let currentUrlIndex = 0;
// let phaseEndTime = null;

// console.log(`\n[📅] TOTAL SCHEDULED MATCHES/PHASES: ${phases.length}`);
// phases.forEach((p, i) => console.log(`  -> Phase ${i + 1}: ${p.urls.length} URLs | Duration: ${p.durationStr}`));

// // Single System Variables
// let browserArgs = []; 
// let browser = null; 
// let page = null;
// let obsProcess = null; let audioProcesses = [];

// async function createBrowserInstance(args) {
//     return await puppeteer.launch({
//         headless: false, 
//         defaultViewport: { width: RES_W, height: RES_H },
//         ignoreDefaultArgs: ['--enable-automation'], 
//         args: args
//     });
// }

// // =========================================================================================
// // 🛡️ OVERLAYS (Restored to Original)
// // =========================================================================================
// async function injectBlackOverlay(page) {
//     if (!page || ENABLE_BLACK_OVERLAY === 'OFF') return;
//     try {
//         await page.evaluate((overlayMode, opacityVal) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-black-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-black-overlay';
//                         let opDecimal = parseInt(opacityVal) / 100;
//                         let baseCss = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; pointer-events: none !important; z-index: 2147483646 !important; opacity: ${opDecimal} !important;`;
                        
//                         if (overlayMode.includes('Borders')) {
//                             container.style.cssText = baseCss;
//                             const topBlock = document.createElement('div'); topBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 40% !important; background-color: #000000 !important;`;
//                             const bottomBlock = document.createElement('div'); bottomBlock.style.cssText = `position: absolute !important; bottom: 0 !important; left: 0 !important; width: 100% !important; height: 30% !important; background-color: #000000 !important;`;
//                             const leftBlock = document.createElement('div'); leftBlock.style.cssText = `position: absolute !important; top: 0 !important; left: 0 !important; width: 20% !important; height: 100% !important; background-color: #000000 !important;`;
//                             const rightBlock = document.createElement('div'); rightBlock.style.cssText = `position: absolute !important; top: 0 !important; right: 0 !important; width: 40% !important; height: 100% !important; background-color: #000000 !important;`;
//                             container.appendChild(topBlock); container.appendChild(bottomBlock); container.appendChild(leftBlock); container.appendChild(rightBlock);
//                         } else if (overlayMode.includes('Full Black')) { container.style.cssText = baseCss + `background-color: #000000 !important;`; } 
//                         else if (overlayMode.includes('Tiny Holes')) { container.style.cssText = baseCss + `background-image: radial-gradient(circle, transparent 1px, #000000 1.5px) !important; background-size: 6px 6px !important; background-color: transparent !important;`; }
//                         let target = document.body || document.documentElement; if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, ENABLE_BLACK_OVERLAY, BLACK_OVERLAY_OPACITY);
//     } catch (e) {}
// }

// async function injectOfficialWatermark(page) {
//      if (!page || !ENABLE_TEXT_OVERLAY) return;
//      try {
//         await page.evaluate((icon, powerText) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-watermark')) {
//                         const overlay = document.createElement('div'); overlay.id = 'sport4u-watermark';

//                         let powerTextHTML = '';
//                         if (powerText && powerText.toLowerCase() !== 'none' && powerText.trim() !== '') {
//                             powerTextHTML = `
//                                 <div style="
//                                     display: inline-block;
//                                     font-size: 5.5vmin; 
//                                     font-weight: 900; 
//                                     text-transform: uppercase;
//                                     letter-spacing: 3px;
//                                     margin-bottom: 2vh;
//                                     padding: 1.2vh 4vw;
//                                     border-radius: 12px;
//                                     color: #ffffff; /* Solid White Text for 100% visibility */
//                                     text-shadow: 2px 2px 4px rgba(0,0,0,1), 0 0 15px rgba(255,255,255,0.6);
//                                     /* Box ka background jo color change karega */
//                                     background: linear-gradient(90deg, rgba(229, 9, 20, 0.85), rgba(255, 115, 0, 0.85), rgba(122, 0, 255, 0.85), rgba(229, 9, 20, 0.85));
//                                     background-size: 200% auto;
//                                     border: 2px solid rgba(255, 255, 255, 0.5);
//                                     box-shadow: 0 10px 25px rgba(0, 0, 0, 0.9), 0 0 25px rgba(255, 115, 0, 0.6);
//                                     animation: bgBoxShift 3s linear infinite, floatPulse 4s ease-in-out infinite;
//                                 ">
//                                     ${powerText}
//                                 </div>
//                             `;
//                         }

//                         overlay.innerHTML = `
//                             <div style="
//                                 font-size: 3.5vmin; 
//                                 margin-top: 2vh; 
//                                 color: #dddddd; 
//                                 text-shadow: 1px 1px 2px #000; 
//                                 text-align: center;
//                                 padding: 3vh;
//                                 border-radius: 15px;
//                                 background: linear-gradient(270deg, #1a0b1c, #0d1a26, #1c110a, #0a1c13, #1c0a0a);
//                                 background-size: 800% 800%;
//                                 animation: moveBg 12s ease infinite, colorShift 120s linear infinite;
//                             ">
//                                 ${powerTextHTML}

//                                 <div style="font-weight: bold; margin-bottom: 1vh;">Guys, please support me ❤️🙏</div>
//                                 <div style="font-size: 2.8vmin; color: #ffffff; font-style: italic; opacity: 0.95;">
//                                     "Before you skip this video, please check the pinned comment... Without it, my hard work feels incomplete. 😢👇"
//                                 </div>
                                
//                                 <div style="
//                                     display: flex;
//                                     justify-content: flex-end;
//                                     padding-right: 4%;
//                                     margin-top: 1.6vh;
//                                 ">
//                                     <div style="
//                                         display: inline-flex;
//                                         align-items: center;
//                                         gap: 6px;
//                                         background: linear-gradient(180deg, #0f3d29 0%, #061f14 100%);
//                                         border: 1.5px solid #d4af37;
//                                         color: #f3d478;
//                                         font-family: 'Georgia', serif;
//                                         font-weight: 700;
//                                         font-size: 2vmin;
//                                         letter-spacing: 1px;
//                                         padding: 0.5vh 2.2vw;
//                                         border-radius: 50px;
//                                         box-shadow: 0 4px 14px rgba(0, 0, 0, 0.7), 0 0 12px rgba(46, 204, 113, 0.25);
//                                     ">
//                                         TRUSTED & VERIFIED <span style="color: #4ade80; font-family: sans-serif; font-weight: 900;">✔</span>
//                                     </div>
//                                 </div>
//                             </div>

//                             <style>
//                                 @keyframes moveBg { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
//                                 @keyframes colorShift { 0% { filter: hue-rotate(0deg); } 100% { filter: hue-rotate(3600deg); } }
                                
//                                 /* Box Background Animation */
//                                 @keyframes bgBoxShift { to { background-position: 200% center; } }
                                
//                                 /* Floating and Pulsing Animation */
//                                 @keyframes floatPulse { 
//                                     0%, 100% { transform: translateY(0px) scale(1); box-shadow: 0 10px 25px rgba(0,0,0,0.9), 0 0 25px rgba(255, 115, 0, 0.6); } 
//                                     50% { transform: translateY(-8px) scale(1.03); box-shadow: 0 15px 35px rgba(0,0,0,1), 0 0 40px rgba(122, 0, 255, 0.8); } 
//                                 }
//                             </style>
//                         `;
                        
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; z-index: 2147483647 !important; background-color: rgba(0, 0, 0, 0.70) !important; color: #ffffff !important; padding: 1vh 2vw !important; font-family: 'Segoe UI', Arial, sans-serif !important; font-size: 4vmin !important; font-weight: bold !important; text-align: center !important; border-top: 0.3vmin solid #e50914 !important; border-bottom: 0.3vmin solid #e50914 !important; width: 100vw !important; height: auto !important; max-height: none !important; overflow: visible !important; box-sizing: border-box !important; display: flex !important; flex-direction: column !important; justify-content: flex-start !important; align-items: center !important; pointer-events: none !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
//                     }
//                 } catch(e) {}
//             }, 1000); 
//         }, MATCH_ICON, CENTER_POWER_TEXT); 
//     } catch (e) {}
// }

// async function injectRandomPicOverlay(page) {
//     if (!page || !ENABLE_PIC_OVERLAY || picSequenceData.length === 0) return;
//     try {
//         await page.evaluate((picArray) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-random-pic')) {
//                         const overlay = document.createElement('img'); overlay.id = 'sport4u-random-pic';
//                         overlay.style.cssText = `position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; object-fit: contain !important; z-index: 2147483647 !important; pointer-events: none !important; display: none !important; background-color: transparent !important;`;
//                         let target = document.body || document.documentElement; if (target) target.appendChild(overlay);
                        
//                         function triggerRandomShow() {
//                             if (!document.getElementById('sport4u-random-pic')) return; 
//                             const nextShowDelay = Math.floor(Math.random() * (15000 - 5000 + 1)) + 5000;
//                             setTimeout(() => {
//                                 const img = document.getElementById('sport4u-random-pic');
//                                 if (img) {
//                                     img.style.setProperty('display', 'block', 'important');
//                                     let currentSeqIndex = 0; 
//                                     img.src = picArray[currentSeqIndex].src; 
                                    
//                                     function showNext() {
//                                         currentSeqIndex++;
//                                         if(currentSeqIndex >= picArray.length) { 
//                                             img.style.setProperty('display', 'none', 'important'); 
//                                             triggerRandomShow(); 
//                                         } else { 
//                                             img.src = picArray[currentSeqIndex].src; 
//                                             setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                         }
//                                     }
//                                     setTimeout(showNext, picArray[currentSeqIndex].duration);
//                                 }
//                             }, nextShowDelay);
//                         }
//                         triggerRandomShow();
//                     }
//                 } catch(e) {}
//             }, 2000); 
//         }, picSequenceData);
//     } catch (e) {}
// }

// async function injectVideoOverlay(page) {
//     if (!page || !videoOverlayBase64 || VIDEO_OVERLAY_MODE === 'OFF') return;
//     try {
//         await page.evaluate((base64Video, mode, position, showSecs, hideSecs) => {
//             let videoState = 'waiting'; 
//             let secondsCounter = 0;
//             setInterval(() => {
//                 try {
//                     let vid = document.getElementById('sport4u-video-overlay');
//                     if (!vid) {
//                         vid = document.createElement('video');
//                         vid.id = 'sport4u-video-overlay'; vid.src = base64Video; vid.muted = true; vid.playsInline = true; vid.loop = true;
                        
//                         // Smart Positioning System
//                         let posCss = '';
//                         if (position === 'Top Left') posCss = 'top: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Top Right') posCss = 'top: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Top Center') posCss = 'top: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
//                         else if (position === 'Middle Center') posCss = 'top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important;';
//                         else if (position === 'Bottom Left') posCss = 'bottom: 3vh !important; left: 2vw !important;';
//                         else if (position === 'Bottom Right') posCss = 'bottom: 3vh !important; right: 2vw !important;';
//                         else if (position === 'Bottom Center') posCss = 'bottom: 3vh !important; left: 50% !important; transform: translateX(-50%) !important;';
                        
//                         vid.style.cssText = `position: fixed !important; width: 25vw !important; z-index: 2147483648 !important; pointer-events: none !important; background-color: transparent !important; transition: opacity 1s ease-in-out !important; border-radius: 12px !important; box-shadow: 0px 10px 30px rgba(0,0,0,0.8) !important; opacity: 0 !important; ${posCss}`;
                        
//                         let target = document.body || document.documentElement; if (target) target.appendChild(vid);
                        
//                         if (mode.includes('Always ON')) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.play().catch(()=>{}); 
//                         }
//                         videoState = 'waiting'; secondsCounter = 0;
//                     }
//                     if (mode.includes('Always ON')) { if (vid.paused) vid.play().catch(()=>{}); return; }
                    
//                     if (videoState === 'waiting') {
//                         secondsCounter++;
//                         if (secondsCounter >= hideSecs) { 
//                             vid.style.setProperty('opacity', '1', 'important'); 
//                             vid.currentTime = 0; 
//                             vid.play().catch(()=>{}); 
//                             videoState = 'playing'; 
//                             secondsCounter = 0; 
//                         }
//                     } else if (videoState === 'playing') {
//                         secondsCounter++;
//                         if (secondsCounter >= showSecs) { 
//                             vid.style.setProperty('opacity', '0', 'important'); 
//                             vid.pause(); 
//                             videoState = 'waiting'; 
//                             secondsCounter = 0; 
//                         }
//                     }
//                 } catch(e) {}
//             }, 1000); 
// }, videoOverlayBase64, VIDEO_OVERLAY_MODE, VIDEO_OVERLAY_POSITION, VIDEO_SHOW_TIME, VIDEO_HIDE_TIME);
//     } catch (e) {}
// }

// async function injectScoreboardOverlay(page) {
//     if (!page || SCOREBOARD_MATCHES === 'OFF' || SCOREBOARD_MATCHES.trim() === '') return;
//     try {
//         await page.evaluate((matchesStr, teamDB) => {
//             setInterval(() => {
//                 try {
//                     if (!document.getElementById('sport4u-scoreboard-overlay')) {
//                         const container = document.createElement('div');
//                         container.id = 'sport4u-scoreboard-overlay';
                        
//                         // Bottom 30% Fixed Container
//                         container.style.cssText = `position: fixed !important; bottom: 0 !important; left: 0 !important; width: 100vw !important; height: 35vh !important; pointer-events: none !important; z-index: 2147483648 !important; background: rgba(0, 0, 0, 0.75) !important; padding: 1.5vh 2vw !important; box-sizing: border-box !important; border-top: 2px solid #e50914 !important; display: flex !important; flex-direction: column !important; flex-wrap: wrap !important; align-content: flex-start !important; gap: 0.5vh 3vw !important;`;

//                         // Pura text pehle '|' se todain taake Leagues alag ho jayein
//                         let leagueGroups = matchesStr.split('|').map(g => g.trim()).filter(g => g.length > 0);

//                         leagueGroups.forEach((group) => {
//                             // Har group ko '=' se todain taake League Name aur Matches alag hon
//                             let parts = group.split('=');
//                             let leagueName = parts.length > 1 ? parts[0].trim() : '';
//                             let matchData = parts.length > 1 ? parts[1].trim() : parts[0].trim();

//                             // 🏆 Agar League ka naam hai, toh pehle uska title render karein
//                             if (leagueName) {
//                                 const headerRow = document.createElement('div');
//                                 headerRow.style.cssText = `width: max-content; color: #ffcc00; font-size: 3vmin; font-weight: 900; font-family: 'Segoe UI', Arial, sans-serif; text-transform: uppercase; letter-spacing: 1px; margin-top: 1vh; margin-bottom: 0.5vh; text-shadow: 1px 1px 2px rgba(0,0,0,0.8); border-bottom: 1px solid rgba(255, 204, 0, 0.5); padding-bottom: 0.2vh;`;
//                                 headerRow.innerText = leagueName;
//                                 container.appendChild(headerRow);
//                             }

//                             // Ab Matches ko '&' se todain aur render karein
//                             let matches = matchData.split('&').map(m => m.trim()).filter(m => m.length > 0);
                            
//                             matches.forEach((matchStr) => {
//                                 let teamParts = matchStr.split(',').map(p => p.trim());
//                                 let t1Id = teamParts[0]; 
//                                 let t2Id = teamParts[1];

//                                 let defaultImg = 'https://upload.wikimedia.org/wikipedia/commons/3/3f/Placeholder_view_vector.svg';
//                                 let t1 = teamDB[t1Id] || { name: 'Team ' + t1Id, flag: defaultImg };
//                                 let t2 = teamDB[t2Id] || { name: 'Team ' + t2Id, flag: defaultImg };

//                                 const row = document.createElement('div');
//                                 row.style.cssText = `display: flex; justify-content: space-between; align-items: center; background: rgba(230, 235, 230, 0.95); border-radius: 4px; padding: 0.5vh 1.5vw; box-shadow: 0 2px 4px rgba(0,0,0,0.5); width: max-content; min-width: 32vw; max-height: 4vh; overflow: hidden; margin-bottom: 0.5vh;`;

//                                 row.innerHTML = `
//                                     <div style="display: flex; align-items: center; justify-content: flex-end; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         ${t1.name} 
//                                         <img src="${t1.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-left: 1vw;">
//                                     </div>
//                                     <div style="padding: 0 1.5vw; font-size: 3vmin; font-weight: 900; color: #333; font-family: 'Courier New', monospace;">
//                                         -
//                                     </div>
//                                     <div style="display: flex; align-items: center; justify-content: flex-start; flex: 1; font-size: 2.5vmin; font-weight: 800; color: #1a1a1a; font-family: 'Segoe UI', Arial, sans-serif; white-space: nowrap;">
//                                         <img src="${t2.flag}" style="height: 2.5vmin; width: auto; max-width: 3.5vmin; object-fit: contain; margin-right: 1vw;"> 
//                                         ${t2.name}
//                                     </div>
//                                 `;
//                                 container.appendChild(row);
//                             });
//                         });

//                         let target = document.body || document.documentElement;
//                         if (target) target.appendChild(container);
//                     }
//                 } catch(e) {}
//             }, 2000);
//         }, SCOREBOARD_MATCHES, TEAM_DB);
//     } catch(e) {}
// }

// async function applyAllOverlays(page) {
//     if(!page) return;
//     await injectBlackOverlay(page);
//     await injectOfficialWatermark(page);
//     await injectRandomPicOverlay(page);
//     await injectVideoOverlay(page);
//     await injectScoreboardOverlay(page); // SCOREBOARD ACTIVATED
// }

// // =========================================================================================
// // 🛡️ NETWORK BLOCKER & FIREWALL
// // =========================================================================================
// async function setupNetworkAdBlocker(p) {
//     if (!p) return;
//     try {
//         await p.setRequestInterception(true);
//         p.on('request', (request) => {
//             const url = request.url().toLowerCase();
//             const type = request.resourceType();

//             if (request.isNavigationRequest() && request.frame() === p.mainFrame()) {
//                 const targetUrl = request.url().toLowerCase();
//                 const adKeywords = ['popads', 'exoclick', 'adsterra', 'onclickads', 'jerkmate', 'adrevenue', 'fanduel', 'bet', 'casino'];
//                 if (adKeywords.some(keyword => targetUrl.includes(keyword))) {
//                     request.abort().catch(()=>{});
//                     return;
//                 }
//             }

//             if (url.includes('popads') || url.includes('exoclick') || url.includes('adsterra') || url.includes('onclickads') || url.includes('jerkmate') || url.includes('adrevenue') || url.includes('fanduel') || url.includes('doubleclick') || (type === 'script' && (url.includes('analytics') || url.includes('tracking') || url.includes('ad-delivery') || url.includes('pop') || url.includes('zone')))) {
//                 request.abort().catch(()=>{});
//             } else {
//                 request.continue().catch(()=>{});
//             }
//         });
//     } catch (e) {}
// }

// async function applyPreloadFirewall(p) {
//     if (!p) return;
//     try {
//         await p.evaluateOnNewDocument(() => {
//             const originalAttachShadow = Element.prototype.attachShadow;
//             Element.prototype.attachShadow = function(init) {
//                 if (init && init.mode === 'closed') init.mode = 'open'; 
//                 const shadowRoot = originalAttachShadow.call(this, init);
//                 const observer = new MutationObserver(() => {
//                     const adElements = shadowRoot.querySelectorAll('in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"], [src*="adexchangerapid"]');
//                     if (adElements.length > 0) { this.remove(); }
//                 });
//                 observer.observe(shadowRoot, { childList: true, subtree: true });
//                 return shadowRoot;
//             };
//             Element.prototype.attachShadow.toString = function() { return "function attachShadow() { [native code] }"; };
//             window.alert = function() {}; window.confirm = function() { return true; }; window.prompt = function() { return null; }; window.open = function() { return null; };
//             Object.defineProperty(window, 'onbeforeunload', { configurable: true, get: function() { return null; }, set: function() { return null; } });
//             document.addEventListener('click', (e) => {
//                 const target = e.target;
//                 if (target && (target.tagName === 'A' || target.closest('a'))) {
//                     const link = target.tagName === 'A' ? target : target.closest('a');
//                     if (link.href && !link.href.includes(window.location.hostname) && !link.href.includes('javascript')) {
//                         e.preventDefault(); e.stopPropagation(); return false;
//                     }
//                 }
//             }, true);

//             const style = document.createElement('style');
//             // FIX 1: Pichli baar wali opacity: 0 hata di taake video fullscreen ho sake
//             style.textContent = `html, body { background-color: #000000 !important; overflow: hidden !important; } in-page-message, [id^="note-"], [id^="missclick-"], [id^="close-"] { display: none !important; opacity: 0 !important; pointer-events: none !important; }`;
//             document.documentElement.appendChild(style);

//             // FIX 2: Naya URL khulte hi puri website ke upar Instant Black Shield laga di
//             if (window.self === window.top) {
//                 const observer = new MutationObserver(() => {
//                     if (document.body && !document.getElementById('instant-black-shield')) {
//                         const shield = document.createElement('div');
//                         shield.id = 'instant-black-shield';
//                         shield.style.cssText = 'position: fixed !important; top: 0 !important; left: 0 !important; width: 100vw !important; height: 100vh !important; background-color: #000000 !important; z-index: 2147483646 !important;';
//                         document.documentElement.appendChild(shield);
//                         observer.disconnect();
//                     }
//                 });
//                 observer.observe(document.documentElement, { childList: true, subtree: true });
//             }
//         });
//     } catch (e) {}
// }

// // =========================================================================================
// // 🛡️ UI OVERLAYS
// // =========================================================================================
// async function showLoadingUI(page, title, sub) {
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return; // 🛑 Empty URL par Reconnecting/Loading spinners block kar do
//     try {
//         await page.evaluate((t, s) => {
//             if (window.self !== window.top) return;
//             let overlay = document.getElementById('smart-stream-overlay');
//             if (overlay) {
//                 const titleEl = overlay.querySelector('.stream-title');
//                 const subEl = overlay.querySelector('.stream-sub');
//                 if (titleEl) titleEl.innerHTML = t;
//                 if (subEl) subEl.innerHTML = s;
//                 overlay.style.setProperty('display', 'flex', 'important');
//                 overlay.style.setProperty('opacity', '1', 'important');
//                 overlay.style.setProperty('z-index', '2147483647', 'important');
//             } else {
//                 overlay = document.createElement('div');
//                 overlay.id = 'smart-stream-overlay';
//                 overlay.innerHTML = `
//                     <style>
//                         #smart-stream-overlay { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; background: #000000 !important; z-index: 2147483647 !important; display: flex !important; flex-direction: column !important; justify-content: center !important; align-items: center !important; color: #ffffff !important; font-family: -apple-system, BlinkMacSystemFont, sans-serif !important; pointer-events: all !important; }
//                         .stream-spinner { width: 80px; height: 80px; border: 6px solid rgba(255, 255, 255, 0.1); border-top: 6px solid #e50914; border-radius: 50%; animation: spin-overlay 1s linear infinite; margin-bottom: 25px; box-shadow: 0 0 25px rgba(229, 9, 20, 0.4); }
//                         .progress-container { width: 300px; height: 6px; background: rgba(255,255,255,0.1); border-radius: 10px; margin-bottom: 30px; overflow: hidden; position: relative; }
//                         .progress-bar-fill { width: 100%; height: 100%; background: linear-gradient(90deg, #e50914, #ff4d4d); position: absolute; left: -100%; animation: shift-progress 2s cubic-bezier(0.4, 0, 0.2, 1) infinite; }
//                         @keyframes spin-overlay { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
//                         @keyframes shift-progress { 0% { left: -100%; } 50% { left: 0; } 100% { left: 100%; } }
//                         .stream-title { font-size: 36px !important; font-weight: 800 !important; letter-spacing: 3px !important; margin-bottom: 15px !important; text-transform: uppercase !important; text-shadow: 0px 4px 10px rgba(0,0,0,0.8) !important; }
//                         .stream-sub { font-size: 20px !important; color: #cccccc !important; text-align: center !important; line-height: 1.6 !important; }
//                     </style>
//                     <div class="stream-spinner"></div>
//                     <div class="progress-container"><div class="progress-bar-fill"></div></div>
//                     <div class="stream-title">${t}</div>
//                     <div class="stream-sub">${s}</div>
//                 `;
//                 document.documentElement.appendChild(overlay);
//             }
//         }, title, sub);
//     } catch (e) {}
// }

// async function hideLoadingUI(page) {
//     try {
//         await page.evaluate(() => {
//             // FIX 3: Jab video ready ho jaye, toh Spinner aur Black Shield dono ko aik sath hata do
//             const overlays = document.querySelectorAll('#smart-stream-overlay, #instant-black-shield');
//             overlays.forEach(overlay => overlay.remove());
//         });
//     } catch (e) {}
// }

// function setupOBSConfig() {
//     const obsDir = path.join(os.homedir(), '.config', 'obs-studio');
//     const profilesDir = path.join(obsDir, 'basic', 'profiles', 'Untitled');
//     const scenesDir = path.join(obsDir, 'basic', 'scenes');

//     fs.mkdirSync(profilesDir, { recursive: true }); fs.mkdirSync(scenesDir, { recursive: true });

//     fs.writeFileSync(path.join(obsDir, 'global.ini'), `[General]\nLicenseAccepted=true\n[BasicWindow]\nShowAutoConfig=false\nWarned=true\n[OBSWebSocket]\nServerEnabled=true\nServerPort=4455\nServerPassword=secret\n`);
    
//     fs.writeFileSync(path.join(profilesDir, 'basic.ini'), `[General]
// Name=Untitled
// [Video]
// BaseCX=${RES_W}
// BaseCY=${RES_H}
// OutputCX=${RES_W}
// OutputCY=${RES_H}
// FPSCommon=30
// [Output]
// Mode=Advanced
// [AdvOut]
// TrackIndex=1
// RecType=Standard
// Encoder=obs_x264
// [obs_x264]
// bitrate=${BITRATE}
// keyint_sec=2
// preset=ultrafast
// profile=main
// tune=zerolatency
// `);

//     let rtmpServer = ""; let streamKey = "";
//     if (YT_KEY && YT_KEY.trim() !== '') {
//         rtmpServer = "rtmp://a.rtmp.youtube.com/live2/"; streamKey = YT_KEY.trim();
//         console.log(`[🚀] TARGET PLATFORM: YOUTUBE`);
//     } else if (FB_KEY && FB_KEY.trim() !== '') {
//         rtmpServer = "rtmps://live-api-s.facebook.com:443/rtmp/"; streamKey = FB_KEY.trim(); 
//         console.log(`[🚀] TARGET PLATFORM: FACEBOOK`);
//     } else {
//         console.log(`[❌] ERROR: Kam az kam ek Stream Key (YouTube ya Facebook) daalna zaroori hai!`);
//         process.exit(1);
//     }

//     const serviceJson = { "settings": { "server": rtmpServer, "key": streamKey }, "type": "rtmp_custom" };
//     fs.writeFileSync(path.join(profilesDir, 'service.json'), JSON.stringify(serviceJson, null, 2));

//     const sceneJson = {
//         "current_scene": "WaitingScene", "current_program_scene": "WaitingScene", "name": "Untitled",
//         "scene_order": [{"name": "WaitingScene"}, {"name": "MainScene"}],
//         "sources": [
//             { "id": "xshm_input", "name": "Screen", "settings": { "show_cursor": false } },
//             { "id": "pulse_output_capture", "name": "Audio", "settings": {} },
//             { "id": "scene", "name": "MainScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true}, {"name": "Audio", "id": 2, "visible": true} ] } },
//             { "id": "scene", "name": "WaitingScene", "settings": { "items": [ {"name": "Screen", "id": 1, "visible": true} ] } }
//         ]
//     };
//     fs.writeFileSync(path.join(scenesDir, 'Untitled.json'), JSON.stringify(sceneJson, null, 2));
// }

// async function forcePlayerFullscreen(p) {
//     if (!p) return;
//     try {
//         await p.evaluate(() => {
//             document.documentElement.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('background-color', 'black', 'important');
//             document.body.style.setProperty('overflow', 'hidden', 'important');
//             document.documentElement.style.setProperty('overflow', 'hidden', 'important');

//             let iframes = Array.from(document.querySelectorAll('iframe'));
//             let mainIframe = null; let maxScore = -1;
//             iframes.forEach(ifr => {
//                 let w = ifr.clientWidth; let h = ifr.clientHeight; let area = w * h;
//                 if (area < 5000) return; let score = area;
//                 if (ifr.hasAttribute('allowfullscreen') || ifr.hasAttribute('webkitallowfullscreen')) score += 10000000;
//                 if (h > w) score = -1;
//                 if (score > maxScore) { maxScore = score; mainIframe = ifr; }
//             });

//             if (mainIframe) {
//                 iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                 mainIframe.style.setProperty('position', 'fixed', 'important');
//                 mainIframe.style.setProperty('top', '0px', 'important');
//                 mainIframe.style.setProperty('left', '0px', 'important');
//                 mainIframe.style.setProperty('width', '100vw', 'important');
//                 mainIframe.style.setProperty('height', '100vh', 'important');
//                 mainIframe.style.setProperty('z-index', '2147483645', 'important'); 
//                 mainIframe.style.setProperty('background-color', 'black', 'important');
//                 mainIframe.style.setProperty('border', 'none', 'important');
//                 mainIframe.style.setProperty('opacity', '1', 'important');
//                 mainIframe.style.setProperty('display', 'block', 'important');
//                 mainIframe.style.setProperty('visibility', 'visible', 'important');
//             }

//             const junkClasses = '.chat, #chat, header, footer, .sidebar, .banner, .ads, [class*="overlay"]:not(#smart-stream-overlay):not(#stream-recovery-overlay):not(#sport4u-watermark):not(#sport4u-black-overlay):not(#sport4u-random-pic):not(#sport4u-video-overlay)';
//             document.querySelectorAll(junkClasses).forEach(el => { try { el.remove(); } catch(e){ el.style.setProperty('display', 'none', 'important'); } });
//         });
//     } catch(e) {}
// }

// async function waitForActiveVisualReady(p) {
//     // 🟢 Agar black screen hai toh video dhundhne ka 20s wait bypass kar do
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) return true; 
    
//     if (!p) return false;
//     let readyCount = 0;
//     for (let i = 0; i < 40; i++) { // Max 20 seconds
//         try {
//             const framePromises = p.frames().map(async (frame) => {
//                 if (frame.isDetached()) return false;
//                 try {
//                     return await frame.evaluate(() => {
//                         const v = document.querySelector('video:not(#sport4u-video-overlay)');
//                         return (v && !v.paused && v.currentTime > 0);
//                     });
//                 } catch(err) { return false; }
//             });
            
//             const results = await Promise.all(framePromises);
//             const isReady = results.some(r => r === true);
            
//             if (isReady) readyCount++; else readyCount = 0;
//             if (readyCount >= 3) return true; // 3 baar tasalli karega
//         } catch(e) {}
//         await new Promise(r => setTimeout(r, 500));
//     }
//     return false;
// }

// async function triggerSmartUnmute(p) {
//     for (const frame of p.frames()) {
//         try {
//             if (frame.isDetached()) continue;
//             await frame.evaluate(() => {
//                 const potentialElements = Array.from(document.querySelectorAll('button, div, span, a, i'));
//                 potentialElements.forEach(el => {
//                     const text = (el.innerText || el.textContent || '').trim().toUpperCase();
//                     const onClickStr = (el.getAttribute('onclick') || '').toLowerCase();
//                     const matchesText = text.includes('UNMUTE') || text.includes('MUTE ME') || text.includes('STREAM UNMUTE') || text.includes('AUDIO');
//                     const matchesJS = onClickStr.includes('unmute') || onClickStr.includes('volume') || onClickStr.includes('audio');
//                     if (matchesText || matchesJS) {
//                         const rect = el.getBoundingClientRect();
//                         const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).display !== 'none';
//                         if (isVisible) { try { el.click(); } catch(e) {} try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); } catch(e) {} }
//                     }
//                 });
//                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(media => { if (media.muted) { media.muted = false; media.volume = 1.0; } });
//             }).catch(() => {});
//         } catch (e) {}
//     }
// }

// async function initializeVideo(p, startMuted) {
//     if (!p) return;
    
//     // 🔴 FIX 1: Agar YAML mein audio OFF hai, toh stream ko permanently mute kar do
//     if (!ENABLE_STREAM_AUDIO) startMuted = true;
    
//     try {
//         if (SERVER_SELECTION !== 'None') {
//             console.log(`[*] Clicking specific Server: ${SERVER_SELECTION}`);
//             let serverClicked = false; let serverAttempts = 0;
//             while (!serverClicked && serverAttempts < 10) { 
//                 serverAttempts++;
//                 try {
//                     const clickSuccess = await p.evaluate((serverName) => {
//                         const buttons = Array.from(document.querySelectorAll('button'));
//                         const targetBtn = buttons.find(b => b.innerText && b.innerText.trim().includes(serverName));
//                         if (targetBtn) { targetBtn.click(); return true; }
//                         return false;
//                     }, SERVER_SELECTION);
//                     if (clickSuccess) { serverClicked = true; await new Promise(r => setTimeout(r, 2000)); await p.bringToFront(); } 
//                     else await new Promise(r => setTimeout(r, 2000));
//                 } catch (err) { await new Promise(r => setTimeout(r, 2000)); }
//             }
//         }

//         console.log('[*] Checking if Video is Autoplaying or Needs a Play Button...');
//         let isVideoPlaying = false; let attempts = 0;

//         while (!isVideoPlaying && attempts < 15) {
//             for (const frame of p.frames()) {
//                 try {
//                     const autoPlayed = await frame.evaluate(() => {
//                         let playing = false;
//                         document.querySelectorAll('video:not(#sport4u-video-overlay)').forEach(v => { if (v.clientWidth > 50 && !v.paused && v.currentTime > 0) { v.muted = false; v.volume = 1.0; playing = true; } });
//                         return playing;
//                     });
//                     if (autoPlayed) { isVideoPlaying = true; break; }

//                     const playBtn = await frame.$('.jw-icon-display[aria-label="Play"], button[data-plyr="play"], .vjs-big-play-button, [class*="unmute"], .fp-play');
//                     if (playBtn) {
//                         const isVisible = await frame.evaluate(el => { const style = window.getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'; }, playBtn);
//                         if (isVisible) { await frame.evaluate(el => el.click(), playBtn); await new Promise(r => setTimeout(r, 3000)); isVideoPlaying = true; break; }
//                     }
//                 } catch (err) {}
//             }
//             if (!isVideoPlaying) await new Promise(r => setTimeout(r, 2000));
//             attempts++;
//         }

//         console.log('[*] Scanning for Exact Real Video Player...');
//         let targetFrame = null;
//         for (const frame of p.frames()) {
//             try { const isRealLiveStream = await frame.evaluate(() => { const vid = document.querySelector('video:not(#sport4u-video-overlay)'); return vid && vid.clientWidth > 50 && vid.clientHeight > 50; }); if (isRealLiveStream) { targetFrame = frame; break; } } catch (e) { }
//         }

//         await forcePlayerFullscreen(p);

//         await p.evaluate(() => {
//             setInterval(() => {
//                 try {
//                     let iframes = Array.from(document.querySelectorAll('iframe'));
//                     let mainIframe = iframes.find(ifr => ifr.style.width === '100vw' && ifr.style.height === '100vh');
//                     if (mainIframe) {
//                         iframes.forEach(ifr => { if (ifr !== mainIframe) { ifr.style.setProperty('display', 'none', 'important'); } });
//                     }
//                 } catch (err) {}
//             }, 500); 
//         }).catch(() => {});

//         if(targetFrame) {
//             await targetFrame.evaluate((muteVideo) => {
//                 window.isStreamMuted = muteVideo; 
//                 setInterval(() => {
//                     try {
//                         const style = document.createElement('style');
//                         style.innerHTML = `.jw-controls, .jw-ui, .plyr__controls, .vjs-control-bar, [data-player] .controls { display: none !important; opacity: 0 !important; visibility: hidden !important; }`;
//                         document.head.appendChild(style);

//                         const mediaElements = document.querySelectorAll('video:not(#sport4u-video-overlay), audio');
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         let realVideo = null;

//                         mediaElements.forEach(media => { media.muted = window.isStreamMuted; media.volume = window.isStreamMuted ? 0.0 : 1.0; });
//                         if (!window.isStreamMuted) document.querySelectorAll('.jw-icon-volume.jw-off, .vjs-vol-muted, .plyr__control--pressed[data-plyr="mute"]').forEach(btn => { try { btn.click(); } catch(e){} });

//                         for (const v of videos) { if (v.clientWidth > 100 && v.clientHeight > 100) { realVideo = v; break; } }
//                         if (!realVideo && videos.length > 0) realVideo = videos[0];

//                         if (realVideo) { 
//                             let playerWrap = realVideo.closest('.jwplayer, #player, .plyr, .vjs-player, .shaka-video-container, [data-player]') || realVideo;
//                             playerWrap.style.setProperty('position', 'fixed', 'important');
//                             playerWrap.style.setProperty('top', '0px', 'important');
//                             playerWrap.style.setProperty('left', '0px', 'important');
//                             playerWrap.style.setProperty('width', '100vw', 'important');
//                             playerWrap.style.setProperty('height', '100vh', 'important');
//                             playerWrap.style.setProperty('z-index', '2147483646', 'important'); 
//                             playerWrap.style.setProperty('background-color', 'black', 'important');
//                             playerWrap.style.setProperty('opacity', '1', 'important');
//                             playerWrap.style.setProperty('visibility', 'visible', 'important');
//                             playerWrap.style.setProperty('display', 'block', 'important');
//                             if (playerWrap !== realVideo) { realVideo.style.setProperty('width', '100%', 'important'); realVideo.style.setProperty('height', '100%', 'important'); }
//                             realVideo.style.setProperty('object-fit', 'contain', 'important');
//                         }
//                     } catch(err) {}
//                 }, 500); 
//             }, startMuted).catch(() => {});
//         }

//     } catch (e) { }

//     // FIX: Smart Unmute tab hi chalega jab YAML mein Audio ON ho
//     if (!startMuted && ENABLE_STREAM_AUDIO) { await triggerSmartUnmute(p); await new Promise(r => setTimeout(r, 1000)); }
    
//     // INJECT ALL OVERLAYS NOW
//     await applyAllOverlays(p);
// }

// async function checkPageStatus(p) {
//     if (!p) return { status: 'DEAD' };
    
//     // 🟢 Agar empty URL hai toh isko hamesha HEALTHY declare karo taake Watchdog page ko refresh ya reload na kare
//     if (typeof IS_EMPTY_URL !== 'undefined' && IS_EMPTY_URL) {
//         return { status: 'HEALTHY', currentTime: Date.now() / 1000, decodedFrames: 1000 };
//     }

//     try {
//         // Saare iframes ko ek sath check karne ki logic (Parallel Promises)
//         const framePromises = p.frames().map(async (frame) => {
//             if (frame.isDetached()) return null;
//             try {
//                 return await Promise.race([
//                     frame.evaluate(() => {
//                         const bodyText = document.body ? document.body.innerText.toLowerCase() : "";
//                         if (bodyText.includes("stream error") || bodyText.includes("stream unavailable") || bodyText.includes("404") || bodyText.includes("domain is blocked") || bodyText.includes("error: forbidden")) {
//                             return { status: 'CRITICAL_ERROR' };
//                         }
                        
//                         // Video dhundne ki ninja technique
//                         const videos = Array.from(document.querySelectorAll('video:not(#sport4u-video-overlay)'));
//                         for (let v of videos) {
//                             if (v.clientWidth > 10 || !v.paused) {
//                                 let frames = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : (v.webkitDecodedFrameCount || 0);
//                                 return { status: 'HEALTHY', currentTime: v.currentTime, decodedFrames: frames };
//                             }
//                         }
//                         return null;
//                     }),
//                     new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 2000))
//                 ]);
//             } catch (err) { return null; }
//         });

//         const results = await Promise.all(framePromises);
        
//         // Agar kisi ek iframe mein bhi video mil gayi toh HEALTHY return kar do
//         for (let res of results) {
//             if (res && res.status === 'CRITICAL_ERROR') return res;
//             if (res && res.status === 'HEALTHY') return res;
//         }
        
//         return { status: 'LOADING_OR_DEAD' }; 
//     } catch (e) { return { status: 'DEAD' }; }
// }
// // =========================================================================================
// // 🔄 SINGLE-SYSTEM WATCHDOG
// // =========================================================================================
// async function startWatchdog() {
//     let lastTime = -1; 
//     let lastDecodedFrames = -1; 
//     let frozenTimestamp = Date.now();
//     let ticks = 0; let setupTime = Date.now(); 
//     let isWarmup = true; const WARMUP_MS = 15000; 
//     let strikes = 0; 
//     let streamStartTime = Date.now();

//     while (true) {
//         if (!browser || !browser.isConnected()) {
//             console.log('\n[🚨] BROWSER DISCONNECTED -> RESTARTING SYSTEM');
//             return; 
//         }

//         let currentUrlStr = urlList[currentUrlIndex].url;
//         let activeStatus = await checkPageStatus(page);

//         if (phaseEndTime && Date.now() >= phaseEndTime) {
//             if (currentPhaseIndex + 1 < phases.length) {
//                 console.log(`\n[⏰] PHASE TIME UP! Switching to Next Phase...`);
//                 currentPhaseIndex++; urlList = phases[currentPhaseIndex].urls; currentUrlIndex = 0;
//                 currentUrlStr = urlList[currentUrlIndex].url;
//                 phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//                 activeStatus.status = 'PHASE_CHANGE'; 
//             } else { phaseEndTime = null; }
//         }

//         if (activeStatus.status === 'DEAD' || activeStatus.status === 'CRITICAL_ERROR' || activeStatus.status === 'LOADING_OR_DEAD') {
//             strikes++;
//             if (strikes < 5) {
//                 console.log(`[⚠️] WARNING: Stream reported ${activeStatus.status} (Strike ${strikes}/5). Verifying...`);
//                 await new Promise(r => setTimeout(r, 2000));
//                 continue; 
//             } else {
//                 activeStatus.status = 'DEAD'; 
//             }
//         } else {
//             strikes = 0; 
//         }

//         if (activeStatus.status === 'HEALTHY' && !isWarmup) {
//             let elapsedMs = Date.now() - streamStartTime;
//             let isExempted = NO_REFRESH_DOMAINS.some(domain => currentUrlStr.includes(domain));
//             if (elapsedMs > FORCE_REFRESH_MS && !isExempted) { activeStatus.status = 'FORCE_REFRESH'; }
//         }

//         if (activeStatus.status === 'HEALTHY') {
//             let isTimeStuck = (lastTime !== -1 && activeStatus.currentTime === lastTime && lastDecodedFrames === activeStatus.decodedFrames);
            
//             if (isTimeStuck) {
//                 // 🛡️ PATIENCE BOOST: 20 seconds tak buffer/freeze bardasht karega!
//                 if (Date.now() - frozenTimestamp > 20000) { activeStatus.status = 'FROZEN'; }
//             } else {
//                 lastTime = activeStatus.currentTime; 
//                 lastDecodedFrames = activeStatus.decodedFrames; 
//                 frozenTimestamp = Date.now();
                
//                 await hideLoadingUI(page); 
//                 for (const frame of page.frames()) {
//                     try { 
//                         if (!frame.isDetached()) { 
//                             frame.evaluate((audioOn) => { 
//                                 window.isStreamMuted = !audioOn; 
//                                 document.querySelectorAll('video:not(#sport4u-video-overlay), audio').forEach(m => { m.muted = !audioOn; m.volume = audioOn ? 1.0 : 0.0; }); 
//                             }, ENABLE_STREAM_AUDIO).catch(()=>{}); 
//                         } 
//                     } catch(e) {}
//                 }
//             }
//         }

//         ticks++;
//         if (ticks === 1 || ticks % 15 === 0) {
//             console.log(`\n==================================================`);
//             console.log(`[💓] STREAM HEARTBEAT: Status is ${activeStatus.status} | Time: ${activeStatus.currentTime !== undefined ? activeStatus.currentTime.toFixed(1) + 's' : 'N/A'} | Frames: ${activeStatus.decodedFrames !== undefined ? activeStatus.decodedFrames : 'N/A'}`);
//             console.log(`[▶️] CURRENTLY LIVE   : Server [${currentUrlIndex}] -> ${currentUrlStr}`);
//             console.log(`==================================================\n`);
//         }

//         if (activeStatus.status === 'FROZEN' || activeStatus.status === 'DEAD' || activeStatus.status === 'FORCE_REFRESH' || activeStatus.status === 'PHASE_CHANGE') {
            
//             strikes = 0; 
            
//             if (isWarmup && (Date.now() - setupTime < WARMUP_MS)) { 
//                 console.log(`[⏳] Ignoring ${activeStatus.status} because stream is in WARM-UP phase.`);
//                 await new Promise(r => setTimeout(r, 2000)); continue; 
//             }

//             console.log(`\n[!] ❌ WATCHDOG ACTION: ${activeStatus.status}. RELOADING PAGE...`);
//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch (e) {}

//             if (activeStatus.status !== 'PHASE_CHANGE' && activeStatus.status !== 'FORCE_REFRESH') {
//                 currentUrlIndex = (currentUrlIndex + 1) % urlList.length;
//             }
            
//             currentUrlStr = urlList[currentUrlIndex].url;

//             try { 
//                 await page.goto('about:blank'); 
//                 await showLoadingUI(page, "SWITCHING SERVER", "Connecting to a new stream...");
//             } catch(e) {}
            
//             try {
//                 await page.goto(currentUrlStr, { waitUntil: 'domcontentloaded', timeout: 60000 });
//                 await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
                
//                 await initializeVideo(page, false); 
                
//                 const activeVisualReady = await waitForActiveVisualReady(page);
//                 if (activeVisualReady) await hideLoadingUI(page);
//             } catch(e) { console.log(`[❌] Navigation Failed. Retrying next tick.`); }
            
//             setupTime = Date.now(); isWarmup = true; streamStartTime = Date.now(); 
//             lastTime = -1; lastDecodedFrames = -1; frozenTimestamp = Date.now();

//             try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {}
//         } 
//         await new Promise(r => setTimeout(r, 2000)); 
//     }
// }

// async function startDirectStreaming() {
//     console.log(`[*] Starting OBS Studio...`); setupOBSConfig();
//     obsProcess = spawn('obs', ['--startstreaming', '--minimize-to-tray']);
    
//     obsProcess.stdout.on('data', (data) => console.log(`[OBS]: ${data.toString().trim()}`));
//     obsProcess.stderr.on('data', (data) => {
//         const msg = data.toString().trim(); if (msg.includes('error') || msg.includes('fail')) console.log(`[OBS Error]: ${msg}`);
//     });

//     if (ENABLE_BACKGROUND_AUDIO) {
//         const bgAudiosInput = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100';
//         const audioConfigs = bgAudiosInput.split(',').map(a => a.trim()).filter(a => a.length > 0);
        
//         for (let config of audioConfigs) {
//             let parts = config.split('::');
//             let audioFile = parts[0].trim();
//             let rawVolume = parts.length > 1 ? parts[1].trim() : '100';
            
//             let tempPath = path.join(process.cwd(), audioFile);
//             if (fs.existsSync(tempPath)) {
//                 let volNumber = parseInt(rawVolume, 10); if (isNaN(volNumber)) volNumber = 100;
//                 let ffplayVolume = volNumber / 100;
//                 let aProc = spawn('ffplay', ['-nodisp', '-loop', '0', '-loglevel', 'warning', '-af', `volume=${ffplayVolume}`, tempPath]);
//                 audioProcesses.push(aProc);
//                 console.log(`[🎵] Playing Background Audio: ${audioFile} at ${volNumber}% volume`);
//             } else {
//                 console.log(`[❌] Background Audio NOT found: ${audioFile}`);
//             }
//         }
//     }

//     console.log('[*] Waiting for OBS to initialize...');
//     await new Promise(r => setTimeout(r, 6000));

//     let isObsConnected = false;
//     for (let attempt = 1; attempt <= 15; attempt++) {
//         try {
//             await Promise.race([obs.connect('ws://127.0.0.1:4455', 'secret'), new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 3000))]);
//             isObsConnected = true; console.log('[+] OBS Connected!'); break;
//         } catch (e) { await new Promise(r => setTimeout(r, 2000)); }
//     }

//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'WaitingScene' }); } catch(e){} }

//     browserArgs = [
//         '--no-sandbox', '--disable-setuid-sandbox', `--window-size=${RES_W},${RES_H}`, '--window-position=0,0', '--kiosk', '--start-fullscreen',
//         '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage', '--ignore-certificate-errors', '--disable-web-security',
//         '--ignore-gpu-blocklist', '--use-gl=egl', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode',
//         '--disable-smooth-scrolling', '--disable-blink-features=AutomationControlled',
//         '--disable-features=Translate,BlinkGenPropertyTrees,CalculateNativeWinOcclusion,NetworkServiceInProcess2',
//         '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'
//     ];
//     if (PROXY_ENGINE.includes('Cloudflare')) browserArgs.push('--proxy-server=socks5://127.0.0.1:40000');

//     browser = await createBrowserInstance(browserArgs); 
//     page = (await browser.pages())[0];

//     browser.on('targetcreated', async (target) => { if (target.type() === 'page') { const newPage = await target.page(); setTimeout(async () => { if (newPage && newPage !== page) { try { await newPage.close(); } catch(e) {} } }, 500); } });

//     await setupNetworkAdBlocker(page);
//     await applyPreloadFirewall(page);
//     await page.bringToFront(); 

//     try { await page.goto(urlList[currentUrlIndex].url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) {}
//     await showLoadingUI(page, "STREAM LOADING", "Optimizing live video connection...");
//     await initializeVideo(page, false); 
    
//     const activeVisualReady = await waitForActiveVisualReady(page);
//     if (activeVisualReady) await hideLoadingUI(page); 
    
//     if (isObsConnected) { try { await obs.call('SetCurrentProgramScene', { sceneName: 'MainScene' }); } catch (e) {} }

//     console.log(`\n[🎥] INITIAL CAPTURE STATUS: Ready to Broadcast`);
//     phaseEndTime = phases[currentPhaseIndex].durationMs ? Date.now() + phases[currentPhaseIndex].durationMs : null;
//     await startWatchdog();
// }

// async function mainLoop() {
//     await loadAllPictures(); // 🖼️ Pehle images net se download kar lo aur memory mein save kar lo
//     while (true) {
//         try { await startDirectStreaming(); } 
//         catch (error) {
//             console.error('\n[🚨] FATAL ENGINE ERROR:', error.message);
//             await cleanup();
//             await new Promise(r => setTimeout(r, 3000));
//         }
//     }
// }

// async function cleanup() {
//     try { await obs.disconnect(); } catch (e) { } 
//     if (browser) { try { await browser.close(); } catch(e) { } browser = null; }
//     if (obsProcess) { try { obsProcess.kill('SIGKILL'); } catch(e) { } obsProcess = null; }
//     if (audioProcesses && audioProcesses.length > 0) { audioProcesses.forEach(ap => { try { ap.kill('SIGKILL'); } catch(e) {} }); audioProcesses = []; }
//     try { execSync('pkill -9 obs || true', { stdio: 'ignore' }); execSync('pkill -9 chrome || true', { stdio: 'ignore' }); execSync('pkill -9 puppeteer || true', { stdio: 'ignore' }); execSync('pkill -9 ffplay || true', { stdio: 'ignore' }); } catch (e) { }
// }

// process.on('SIGINT', async () => { await cleanup(); process.exit(0); });

// const exactDurationMs = parseDurationToMs(process.env.CUSTOM_DURATION || 'None');
// if (exactDurationMs) { setTimeout(async () => { await cleanup(); process.exit(0); }, exactDurationMs); } 
// else {
//     // 🔄 SMART HANDOFF SYSTEM: Naya runner jaldi trigger hoga taake usko setup ka poora time mile
//     setTimeout(() => {
//         try {
//             const targetUrls = process.env.TARGET_URLS || 'https://sport4u.online'; 
//             const quality = process.env.STREAM_QUALITY || '110KBps (Balanced 480p)'; 
//             const server = process.env.SERVER_SELECTION || 'None';
//             const format = process.env.STREAM_FORMAT || 'Original (16:9 Standard)'; 
//             const blackOverlayStatus = process.env.ENABLE_BLACK_OVERLAY || 'OFF'; 
//             const blackOverlayOpacity = process.env.BLACK_OVERLAY_OPACITY || '100';
//             const streamAudioStatus = process.env.ENABLE_STREAM_AUDIO || 'ON';
//             const bgAudioStatus = process.env.ENABLE_BACKGROUND_AUDIO || 'ON'; 
//             const bgAudiosInputStatus = process.env.BACKGROUND_AUDIOS || 'audio804.mp3::100'; 
//             const picOverlayStatus = process.env.ENABLE_PIC_OVERLAY || 'OFF'; 
//             const textOverlayStatus = process.env.ENABLE_TEXT_OVERLAY || 'ON';
//             const videoOverlayStatus = process.env.ENABLE_VIDEO_OVERLAY || 'OFF'; 
//             const watermarkIconStatus = process.env.WATERMARK_ICON || 'Football ⚽';
//             const videoPositionStatus = process.env.VIDEO_OVERLAY_POSITION || 'Middle Center';
//             const videoShowStatus = process.env.VIDEO_SHOW_TIME || '10';
//             const videoHideStatus = process.env.VIDEO_HIDE_TIME || '5';
//             const scoreboardMatchesStatus = process.env.SCOREBOARD_MATCHES || 'OFF';
            
//             console.log("[⏳] SMART HANDOFF: Triggering new GitHub Workflow in background...");
//             const cmd = `gh workflow run main.yml -f target_urls="${targetUrls}" -f youtube_stream_key="${YT_KEY}" -f facebook_stream_key="${FB_KEY}" -f stream_format="${format}" -f stream_quality="${quality}" -f server_selection="${server}" -f proxy_engine="${PROXY_ENGINE}" -f enable_black_overlay="${blackOverlayStatus}" -f black_overlay_opacity="${blackOverlayOpacity}" -f enable_stream_audio="${streamAudioStatus}" -f enable_background_audio="${bgAudioStatus}" -f enable_pic_overlay="${picOverlayStatus}" -f pic_urls="${PIC_URLS_INPUT}" -f enable_text_overlay="${textOverlayStatus}" -f watermark_icon="${watermarkIconStatus}" -f center_power_text="${CENTER_POWER_TEXT}" -f enable_video_overlay="${videoOverlayStatus}" -f video_overlay_position="${videoPositionStatus}" -f video_show_time="${videoShowStatus}" -f video_hide_time="${videoHideStatus}" -f background_audios="${bgAudiosInputStatus}" -f scoreboard_matches="${scoreboardMatchesStatus}" -f custom_duration="None"`;
//             execSync(cmd, { stdio: 'inherit' });
            
//             // 8 Minutes (480000ms) overlap time for new runner setup and OBS takeover
//             setTimeout(async () => { 
//                 console.log("[🔄] Handoff Time! Stopping old stream to let the new runner take over instantly.");
//                 await cleanup(); 
//                 process.exit(0); 
//             }, 480000); 
//         } catch (err) { }
//     }, 21000000); // Trigger at 5 hours 50 minutes (21000000ms)
// }

// mainLoop();
